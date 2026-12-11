package main

import (
	"bufio"
	"bytes"
	"context"
	"slices"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
	gomessage "github.com/emersion/go-message"
	"github.com/emersion/go-message/textproto"
)

const (
	maxMetadataFetchMessages = 20_000
	maxContentFetchMessages  = 256
	maxCommandMIMEBytes      = 64 << 20
	maxFetchSections         = 16
	contentCommandTimeout    = 90 * time.Second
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
	content := options.Envelope || options.BodyStructure != nil || len(options.BodySection) != 0
	headerOnly := content && options.BodyStructure == nil && !slices.ContainsFunc(options.BodySection, func(section *imap.FetchItemBodySection) bool {
		return len(section.Part) != 0 || section.Specifier != imap.PartSpecifierHeader
	})
	limit := maxMetadataFetchMessages
	if content && !headerOnly {
		limit = maxContentFetchMessages
	}
	matches, err := s.selected.matching(data, set, limit)
	if err != nil || len(matches) == 0 {
		return err
	}
	if content || (options.RFC822Size && slices.ContainsFunc(matches, func(msg selectedMessage) bool { return msg.Size == nil })) {
		select {
		case s.mail.mimeWork <- struct{}{}:
			defer func() { <-s.mail.mimeWork }()
		default:
			return no("LIMIT", "Too many message transfers. Try again shortly.")
		}
	}
	markSeen := !s.selected.readOnly && !data.ReadOnly && hasFlag(data.writableFlags(), imap.FlagSeen) &&
		slices.ContainsFunc(options.BodySection, func(section *imap.FetchItemBodySection) bool { return !section.Peek })
	var readCount, readBytes, responseBytes int
	for _, msg := range matches {
		if ctx.Err() != nil {
			return unavailable
		}
		var fetched fetchData
		if msg.Size != nil {
			fetched.size = *msg.Size
		}
		if content || (options.RFC822Size && msg.Size == nil) {
			fetchHeader := headerOnly && (!options.RFC822Size || msg.Size != nil)
			if !fetchHeader && (readCount == maxContentFetchMessages || (msg.Size != nil && *msg.Size > int64(maxCommandMIMEBytes-readBytes))) {
				return workLimit
			}
			operation := "mime"
			if fetchHeader {
				operation = "header"
			} else {
				readCount++
			}
			raw, err := s.messageContent(ctx, operation, msg.UID)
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
			if fetchHeader && msg.Size != nil {
				fetched.size = *msg.Size
			}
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
		if options.Flags || changed {
			s.selected.Messages[msg.seq-1].Flags = msg.Flags
		}
	}
	return nil
}

func (s *session) messageContent(ctx context.Context, operation string, uid imap.UID) ([]byte, error) {
	var raw []byte
	err := s.call(ctx, request{Operation: operation, Folder: s.selected.folder, UID: uid}, &raw)
	return raw, err
}

func prepareFetch(raw []byte, options *imap.FetchOptions, responseBytes *int) (fetchData, error) {
	data := fetchData{size: int64(len(raw))}
	var opaqueBody []byte
	needsHeader := options.Envelope || options.BodyStructure != nil || slices.ContainsFunc(options.BodySection, func(section *imap.FetchItemBodySection) bool {
		return len(section.Part) != 0 || section.Specifier != imap.PartSpecifierNone
	})
	if needsHeader {
		source := bytes.NewReader(raw)
		reader := bufio.NewReader(source)
		header, err := textproto.ReadHeader(reader)
		if err == nil && slices.ContainsFunc(options.BodySection, func(section *imap.FetchItemBodySection) bool {
			return slices.Equal(section.Part, []int{1}) && section.Specifier == imap.PartSpecifierNone
		}) {
			media, params := mediaType(gomessage.Header{Header: header}, "")
			if strings.HasPrefix(media, "multipart/") {
				body := raw[len(raw)-source.Len()-reader.Buffered():]
				multipart := textproto.NewMultipartReader(bytes.NewReader(body), params["boundary"])
				if _, err := multipart.NextPart(); err != nil {
					opaqueBody = body
				}
			}
		}
		limits := &mimeLimits{}
		if err != nil && options.BodyStructure != nil {
			data.body = opaqueBodyStructure(uint32(len(raw)))
		} else if options.BodyStructure != nil {
			data.body, err = structure(header, reader, "", 1, limits)
			if err != nil {
				return fetchData{}, err
			}
		} else if err := limits.check(header, 1); err != nil {
			return fetchData{}, err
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
		case opaqueBody != nil && slices.Equal(section.Part, []int{1}) && section.Specifier == imap.PartSpecifierNone:
			part = partialBody(opaqueBody, section.Partial)
		default:
			part = imapserver.ExtractBodySection(bytes.NewReader(raw), section)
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
