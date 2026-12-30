package main

import (
	"bytes"
	"context"
	"io"
	"iter"
	"slices"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
	"github.com/emersion/go-message/textproto"
)

const (
	maxContentFetchMessages = 256
	maxCommandMIMEBytes     = 64 << 20
	maxFetchSections        = 16
	contentCommandTimeout   = 90 * time.Second
)

// The service already counts this much for every message it reads.
const minimumDownloadBytes = 16_000

type fetchData struct {
	size     int64
	envelope *imap.Envelope
	body     imap.BodyStructure
	sections [][]byte
}

type fetchBudget struct {
	readBytes     int
	responseBytes int
	sectionReads  io.LimitedReader
}

func (s *session) Fetch(w *imapserver.FetchWriter, set imap.NumSet, options *imap.FetchOptions) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.discardPending()
	if len(options.BinarySection)+len(options.BinarySectionSize) != 0 || options.ModSeq {
		return bad("Unsupported FETCH item")
	}
	if len(options.BodySection) > maxFetchSections {
		return workLimit
	}
	for _, section := range options.BodySection {
		if len(section.Part) > maxMIMEDepth || len(section.HeaderFields)+len(section.HeaderFieldsNot) > 128 {
			return workLimit
		}
		if section.Partial != nil && (section.Partial.Offset < 0 || section.Partial.Size < 0) {
			return bad("Invalid FETCH byte range")
		}
	}
	ctx, cancel := context.WithTimeout(s.ctx, contentCommandTimeout)
	defer cancel()
	data, err := s.current(ctx)
	if err != nil {
		return err
	}
	needsHeader := options.Envelope || len(options.BodySection) != 0
	needsMIME := options.BodyStructure != nil || slices.ContainsFunc(options.BodySection, func(section *imap.FetchItemBodySection) bool {
		return len(section.Part) != 0 || section.Specifier != imap.PartSpecifierHeader
	})
	matches, err := s.selected.matching(data, set)
	if err != nil {
		return err
	}
	batchSize := maxHeaderBatch
	if needsMIME {
		batchSize = 1
		count := 0
		for _, err := range matches {
			if err != nil {
				return err
			}
			count++
			if count > maxContentFetchMessages {
				return workLimit
			}
		}
	}
	hasSlot := false
	markSeen := !s.selected.readOnly && !data.ReadOnly && hasFlag(data.writableFlags(), imap.FlagSeen) &&
		slices.ContainsFunc(options.BodySection, func(section *imap.FetchItemBodySection) bool { return !section.Peek })
	budget := fetchBudget{sectionReads: io.LimitedReader{N: maxCommandMIMEBytes + 1}}
	for batch, err := range fetchBatches(matches, batchSize) {
		if err != nil {
			return err
		}
		if !hasSlot && (needsMIME || needsHeader || (options.RFC822Size && slices.ContainsFunc(batch, func(msg selectedMessage) bool { return msg.Size == nil }))) {
			select {
			case s.mail.mimeWork <- struct{}{}:
				hasSlot = true
				defer func() { <-s.mail.mimeWork }()
			default:
				return no("LIMIT", "Too many message transfers. Try again shortly.")
			}
		}
		if ctx.Err() != nil {
			return unavailable
		}
		var headers []headerMetadata
		if !needsMIME && (needsHeader || options.RFC822Size) {
			var uids []imap.UID
			for _, msg := range batch {
				if needsHeader || msg.Size == nil {
					uids = append(uids, msg.UID)
				}
			}
			if len(uids) != 0 {
				headers, err = s.messageHeaders(ctx, uids)
				if err != nil {
					return err
				}
				for _, item := range headers {
					budget.readBytes += len(item.Header)
				}
				if budget.readBytes > maxCommandMIMEBytes {
					return workLimit
				}
			}
		}

		var prepared [maxHeaderBatch]fetchData
		headerIndex := 0
		for i, msg := range batch {
			if msg.Size != nil {
				prepared[i].size = *msg.Size
			}
			if needsMIME {
				if msg.Size != nil && *msg.Size > int64(maxCommandMIMEBytes-budget.readBytes) {
					return workLimit
				}
				delivered := deliveredBytes(options)
				raw, err := s.messageContent(ctx, msg.UID, delivered)
				if err != nil {
					return err
				}
				budget.readBytes += len(raw)
				if budget.readBytes > maxCommandMIMEBytes {
					return workLimit
				}
				prepared[i], err = budget.prepare(raw, options)
				if err != nil {
					return err
				}
				counted := minimumDownloadBytes
				if delivered > 0 {
					counted = max(counted, len(raw))
				}
				if err := s.countDownload(ctx, msg.UID, sectionBytes(prepared[i])-counted); err != nil {
					return err
				}
			} else if headerIndex < len(headers) && headers[headerIndex].UID == msg.UID {
				item := headers[headerIndex]
				headerIndex++
				if needsHeader {
					prepared[i], err = budget.prepare(item.Header, options)
					if err != nil {
						return err
					}
				}
				prepared[i].size = *item.Size
			}
		}
		if !needsMIME && len(headers) != 0 {
			extra := sectionBytes(prepared[:]...)
			for _, item := range headers {
				extra -= len(item.Header)
			}
			if err := s.countDownload(ctx, headers[0].UID, extra); err != nil {
				return err
			}
		}
		if needsMIME || len(headers) != 0 {
			if err := s.checkContentAccess(ctx); err != nil {
				return err
			}
		}
		for i, msg := range batch {
			changed := false
			if markSeen && !hasFlag(msg.Flags, imap.FlagSeen) {
				updated, err := s.changeFlags(ctx, []imap.UID{msg.UID}, "add", []imap.Flag{imap.FlagSeen})
				if err != nil {
					return err
				}
				newFlags, found := updated[msg.UID]
				if !found {
					continue
				}
				msg.Flags = newFlags
				changed = true
			}
			if err := prepared[i].write(w.CreateMessage(msg.seq), msg, options, changed); err != nil {
				return err
			}
			if changed || (options.Flags && data.index != s.selected.index) {
				known, err := s.selected.index.at(int(msg.seq)-1, true)
				if err != nil {
					return err
				}
				if err := known.setFlags(msg.Flags); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func fetchBatches(messages iter.Seq2[selectedMessage, error], size int) iter.Seq2[[]selectedMessage, error] {
	return func(yield func([]selectedMessage, error) bool) {
		batch := make([]selectedMessage, 0, size)
		for msg, err := range messages {
			if err != nil {
				yield(nil, err)
				return
			}
			batch = append(batch, msg)
			if len(batch) == size {
				if !yield(batch, nil) {
					return
				}
				batch = batch[:0]
			}
		}
		if len(batch) > 0 {
			yield(batch, nil)
		}
	}
}

func (s *session) messageContent(ctx context.Context, uid imap.UID, delivered int64) ([]byte, error) {
	var raw []byte
	err := s.call(ctx, request{Operation: "mime", Folder: s.selected.folder, UID: uid, DeliveredBytes: &delivered}, &raw)
	return raw, err
}

// The service limits daily downloads. A whole message counts before it is read.
// Clients also read ranges, single parts and the same part several times. The size
// of those is only known afterwards, so what is left is counted then.
func deliveredBytes(options *imap.FetchOptions) int64 {
	for _, section := range options.BodySection {
		if section.Partial == nil && len(section.Part) == 0 &&
			(section.Specifier == imap.PartSpecifierNone || section.Specifier == imap.PartSpecifierText) {
			return maxMIMEBytes
		}
	}
	return 0
}

func sectionBytes(messages ...fetchData) int {
	total := 0
	for _, message := range messages {
		for _, section := range message.sections {
			total += len(section)
		}
	}
	return total
}

func (s *session) countDownload(ctx context.Context, uid imap.UID, extra int) error {
	if extra <= 0 {
		return nil
	}
	var none []byte
	// The service takes the minimum off again.
	return s.call(ctx, request{Operation: "mime", Folder: s.selected.folder, UID: uid, MeasuredBytes: extra + minimumDownloadBytes}, &none)
}

func (s *session) messageHeaders(ctx context.Context, uids []imap.UID) ([]headerMetadata, error) {
	var result struct{ Messages []headerMetadata }
	if err := s.call(ctx, request{Operation: "headers", Folder: s.selected.folder, UIDs: uids}, &result); err != nil {
		return nil, err
	}
	if len(result.Messages) != len(uids) {
		return nil, unavailable
	}
	for i, item := range result.Messages {
		if item.UID != uids[i] || item.Header == nil || len(item.Header) > maxHeaderSize ||
			item.Size == nil || *item.Size < int64(len(item.Header)) {
			return nil, unavailable
		}
	}
	return result.Messages, nil
}

func (budget *fetchBudget) prepare(raw []byte, options *imap.FetchOptions) (fetchData, error) {
	defer func() { budget.sectionReads.R = nil }()
	data := fetchData{size: int64(len(raw))}
	var root *mimePart
	var body []byte
	var opaqueMultipart bool
	var limits mimeLimits
	needsHeader := options.Envelope || options.BodyStructure != nil || slices.ContainsFunc(options.BodySection, func(section *imap.FetchItemBodySection) bool {
		return len(section.Part) != 0 || section.Specifier != imap.PartSpecifierNone
	})
	if needsHeader {
		source := bytes.NewReader(raw)
		header, reader, err := readMIMEHeader(source)
		if err == mimeHeaderLimit {
			return fetchData{}, err
		}
		if err == nil {
			body = raw[len(raw)-source.Len()-reader.Buffered():]
			root, err = limits.part(header, reader, "", 1)
			if err != nil {
				return fetchData{}, err
			}
			if options.BodyStructure != nil {
				structureLimits := limits
				data.body, err = root.structure(&structureLimits)
				if err != nil {
					return fetchData{}, err
				}
			}
			if strings.HasPrefix(root.media, "multipart/") && slices.ContainsFunc(options.BodySection, func(section *imap.FetchItemBodySection) bool {
				return slices.Equal(section.Part, []int{1}) && section.Specifier == imap.PartSpecifierNone
			}) {
				budget.sectionReads.R = bytes.NewReader(body)
				multipart := textproto.NewMultipartReader(&budget.sectionReads, root.params["boundary"])
				_, err := multipart.NextPart()
				if budget.sectionReads.N == 0 {
					return fetchData{}, workLimit
				}
				opaqueMultipart = err != nil
			}
		} else if options.BodyStructure != nil {
			data.body = opaqueBodyStructure(uint32(len(raw)))
		}
		if options.Envelope {
			data.envelope = imapserver.ExtractEnvelope(header)
		}
	}
	for _, section := range options.BodySection {
		var part []byte
		switch {
		case len(section.Part) == 0 && section.Specifier == imap.PartSpecifierNone:
			part = partialBody(raw, section.Partial)
		case len(section.Part) == 0 && section.Specifier == imap.PartSpecifierText,
			opaqueMultipart && slices.Equal(section.Part, []int{1}) && section.Specifier == imap.PartSpecifierNone:
			part = partialBody(body, section.Partial)
		case root != nil:
			// A one-byte partial can drain every preceding MIME part. Reset
			// the source for each selector, keeping the command-wide allowance.
			budget.sectionReads.R = bytes.NewReader(body)
			root.body = &budget.sectionReads
			sectionLimits := limits
			var err error
			part, err = root.section(section, section.Part, true, &sectionLimits)
			if budget.sectionReads.N == 0 {
				return fetchData{}, workLimit
			}
			if err != nil {
				return fetchData{}, err
			}
		}
		budget.responseBytes += len(part)
		if budget.responseBytes > maxCommandMIMEBytes {
			return fetchData{}, workLimit
		}
		data.sections = append(data.sections, part)
	}
	return data, nil
}

func (data fetchData) write(w *imapserver.FetchResponseWriter, msg selectedMessage, options *imap.FetchOptions, changed bool) (err error) {
	defer func() {
		closeErr := w.Close()
		if err == nil {
			err = closeErr
		}
	}()
	if options.UID {
		w.WriteUID(msg.UID)
	}
	if options.Flags || changed {
		w.WriteFlags(msg.Flags)
	}
	if options.InternalDate {
		w.WriteInternalDate(msg.InternalDate)
	}
	if options.RFC822Size {
		w.WriteRFC822Size(data.size)
	}
	if options.Envelope {
		w.WriteEnvelope(data.envelope)
	}
	if options.BodyStructure != nil {
		w.WriteBodyStructure(data.body)
	}
	for i, section := range options.BodySection {
		if data.sections[i] == nil {
			if writer, ok := any(w).(interface {
				WriteMissingBodySection(*imap.FetchItemBodySection)
			}); ok {
				writer.WriteMissingBodySection(section)
				continue
			}
		}
		literal := w.WriteBodySection(section, int64(len(data.sections[i])))
		_, writeErr := literal.Write(data.sections[i])
		closeErr := literal.Close()
		if writeErr != nil {
			return writeErr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}
