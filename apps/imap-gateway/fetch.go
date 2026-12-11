package main

import (
	"bytes"
	"context"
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

type fetchData struct {
	size     int64
	envelope *imap.Envelope
	body     imap.BodyStructure
	sections [][]byte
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
	if needsMIME {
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
	var readBytes, responseBytes int
	for batch, err := range fetchBatches(matches) {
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
					readBytes += len(item.Header)
				}
				if readBytes > maxCommandMIMEBytes {
					return workLimit
				}
			}
		}

		for _, msg := range batch {
			var fetched fetchData
			if msg.Size != nil {
				fetched.size = *msg.Size
			}
			if needsMIME {
				if msg.Size != nil && *msg.Size > int64(maxCommandMIMEBytes-readBytes) {
					return workLimit
				}
				raw, err := s.messageContent(ctx, msg.UID)
				if err != nil {
					return err
				}
				readBytes += len(raw)
				if readBytes > maxCommandMIMEBytes {
					return workLimit
				}
				fetched, err = prepareFetch(raw, options, &responseBytes)
				if err != nil {
					return err
				}
			} else if len(headers) != 0 && headers[0].UID == msg.UID {
				item := headers[0]
				headers = headers[1:]
				if needsHeader {
					fetched, err = prepareFetch(item.Header, options, &responseBytes)
					if err != nil {
						return err
					}
				}
				fetched.size = *item.Size
			}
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
			if err := fetched.write(w.CreateMessage(msg.seq), msg, options, changed); err != nil {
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

func fetchBatches(messages iter.Seq2[selectedMessage, error]) iter.Seq2[[]selectedMessage, error] {
	return func(yield func([]selectedMessage, error) bool) {
		batch := make([]selectedMessage, 0, maxHeaderBatch)
		for msg, err := range messages {
			if err != nil {
				yield(nil, err)
				return
			}
			batch = append(batch, msg)
			if len(batch) == maxHeaderBatch {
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

func (s *session) messageContent(ctx context.Context, uid imap.UID) ([]byte, error) {
	var raw []byte
	err := s.call(ctx, request{Operation: "mime", Folder: s.selected.folder, UID: uid}, &raw)
	return raw, err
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

func prepareFetch(raw []byte, options *imap.FetchOptions, responseBytes *int) (fetchData, error) {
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
				multipart := textproto.NewMultipartReader(bytes.NewReader(body), root.params["boundary"])
				_, err := multipart.NextPart()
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
			root.body = bytes.NewReader(body)
			sectionLimits := limits
			var err error
			part, err = root.section(section, section.Part, true, &sectionLimits)
			if err != nil {
				return fetchData{}, err
			}
		}
		*responseBytes += len(part)
		if *responseBytes > maxCommandMIMEBytes {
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
