package main

import (
	"bufio"
	"bytes"
	"io"
	"strings"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
	gomessage "github.com/emersion/go-message"
	_ "github.com/emersion/go-message/charset"
	"github.com/emersion/go-message/textproto"
)

const (
	maxMIMEDepth  = 20
	maxMIMEParts  = 512
	maxHeaderSize = 256 << 10
)

var invalidMIME = no("CANNOT", "Stored message MIME could not be read")
var mimeHeaderLimit = no("LIMIT", "Message exceeds the header size limit")

type mimeLimits struct {
	parts       int
	headerBytes int
}

func (l *mimeLimits) check(header textproto.Header, depth int) error {
	l.parts++
	if depth > maxMIMEDepth || l.parts > maxMIMEParts {
		return no("LIMIT", "Message exceeds the MIME complexity limit")
	}
	var size int
	for fields := header.Fields(); fields.Next(); {
		raw, err := fields.Raw()
		if err != nil {
			return invalidMIME
		}
		size += len(raw)
		if size > maxHeaderSize {
			return mimeHeaderLimit
		}
	}
	l.headerBytes += size
	return nil
}

func mediaType(header gomessage.Header, parent string) (string, map[string]string) {
	if parent == "multipart/digest" && !header.Has("Content-Type") {
		return "message/rfc822", nil
	}
	media, params, err := header.ContentType()
	if err != nil {
		return "application/octet-stream", nil
	}
	return strings.ToLower(media), params
}

func embeddedMessage(media string) bool {
	return media == "message/rfc822" || media == "message/global"
}

func readMIMEHeader(source io.Reader) (textproto.Header, *bufio.Reader, error) {
	limited := &io.LimitedReader{R: source, N: maxHeaderSize + 2}
	reader := bufio.NewReader(limited)
	header, err := textproto.ReadHeader(reader)
	if err != nil && limited.N == 0 {
		err = mimeHeaderLimit
	}
	limited.N = maxMIMEBytes
	return header, reader, err
}

type mimePart struct {
	header gomessage.Header
	body   io.Reader
	media  string
	params map[string]string
	depth  int
}

func (limits *mimeLimits) part(rawHeader textproto.Header, body io.Reader, parent string, depth int) (*mimePart, error) {
	if err := limits.check(rawHeader, depth); err != nil {
		return nil, err
	}
	header := gomessage.Header{Header: rawHeader}
	media, params := mediaType(header, parent)
	return &mimePart{header: header, body: body, media: media, params: params, depth: depth}, nil
}

func (part mimePart) nextPart(reader *textproto.MultipartReader, limits *mimeLimits) (*mimePart, error) {
	next, err := reader.NextPart()
	if err != nil {
		return nil, nil
	}
	return limits.part(next.Header, next, part.media, part.depth+1)
}

func (part mimePart) withEmbeddedMessage(limits *mimeLimits, visit func(*mimePart) error) (lines int64, readable bool, err error) {
	entity, err := gomessage.New(part.header, part.body)
	if err != nil {
		return 0, false, nil
	}
	decoded := &countedBody{Reader: entity.Body, countLines: true}
	header, reader, err := readMIMEHeader(decoded)
	if err == mimeHeaderLimit {
		return 0, false, err
	}
	if err != nil {
		return 0, false, nil
	}
	child, err := limits.part(header, reader, "", part.depth+1)
	if err != nil {
		return 0, false, err
	}
	if err := visit(child); err != nil {
		return 0, false, err
	}
	_, _ = io.Copy(io.Discard, reader)
	return decoded.lines, !decoded.readFailed, nil
}

func (entity mimePart) structure(limits *mimeLimits) (imap.BodyStructure, error) {
	header := entity.header
	primary, subtype, _ := strings.Cut(entity.media, "/")
	if subtype == "" {
		primary, subtype = "application", "octet-stream"
	}
	var disposition *imap.BodyStructureDisposition
	if kind, params, err := header.ContentDisposition(); err == nil && kind != "" {
		disposition = &imap.BodyStructureDisposition{Value: kind, Params: params}
	}
	var languages []string
	for _, language := range strings.Split(header.Get("Content-Language"), ",") {
		if language = strings.TrimSpace(language); language != "" {
			languages = append(languages, language)
		}
	}
	location := header.Get("Content-Location")
	if primary == "multipart" {
		counter := &countedBody{Reader: entity.body}
		out := &imap.BodyStructureMultiPart{Subtype: subtype, Extended: &imap.BodyStructureMultiPartExt{
			Params: entity.params, Disposition: disposition, Language: languages, Location: location,
		}}
		reader := textproto.NewMultipartReader(counter, entity.params["boundary"])
		for {
			part, err := entity.nextPart(reader, limits)
			if err != nil {
				return nil, err
			}
			if part == nil {
				break
			}
			child, err := part.structure(limits)
			if err != nil {
				return nil, err
			}
			out.Children = append(out.Children, child)
		}
		if len(out.Children) != 0 {
			return out, nil
		}
		_, _ = io.Copy(io.Discard, counter)
		return opaqueBodyStructure(counter.size), nil
	}
	part := &imap.BodyStructureSinglePart{
		Type: primary, Subtype: subtype, Params: entity.params, ID: header.Get("Content-ID"),
		Description: header.Get("Content-Description"), Encoding: header.Get("Content-Transfer-Encoding"),
		Extended: &imap.BodyStructureSinglePartExt{Disposition: disposition, Language: languages, Location: location},
	}
	if part.Encoding == "" {
		part.Encoding = "7bit"
	}
	counter := &countedBody{Reader: entity.body, countLines: primary == "text"}
	if embeddedMessage(entity.media) {
		entity.body = counter
		var message imap.BodyStructureMessageRFC822
		lines, readable, err := entity.withEmbeddedMessage(limits, func(child *mimePart) error {
			message.Envelope = imapserver.ExtractEnvelope(child.header.Header)
			var err error
			message.BodyStructure, err = child.structure(limits)
			return err
		})
		if err != nil {
			return nil, err
		}
		_, _ = io.Copy(io.Discard, counter)
		if !readable {
			return opaqueBodyStructure(counter.size), nil
		}
		message.NumLines = lines
		part.MessageRFC822 = &message
	} else {
		_, _ = io.Copy(io.Discard, counter)
	}
	part.Size = counter.size
	if primary == "text" {
		part.Text = &imap.BodyStructureText{NumLines: counter.lines}
	}
	return part, nil
}

func opaqueBodyStructure(size uint32) *imap.BodyStructureSinglePart {
	return &imap.BodyStructureSinglePart{
		Type: "application", Subtype: "octet-stream", Encoding: "7bit", Size: size,
		Extended: &imap.BodyStructureSinglePartExt{},
	}
}

type countedBody struct {
	io.Reader
	countLines bool
	readFailed bool
	size       uint32
	lines      int64
}

func (r *countedBody) Read(buf []byte) (int, error) {
	n, err := r.Reader.Read(buf)
	r.size += uint32(n)
	if err != nil && err != io.EOF {
		r.readFailed = true
	}
	if r.countLines {
		r.lines += int64(bytes.Count(buf[:n], []byte{'\n'}))
	}
	return n, err
}

func partialBody(data []byte, partial *imap.SectionPartial) []byte {
	if partial == nil {
		return data
	}
	if partial.Offset >= int64(len(data)) {
		return data[len(data):]
	}
	size := int64(len(data)) - partial.Offset
	if partial.Size >= 0 {
		size = min(partial.Size, size)
	}
	return data[partial.Offset : partial.Offset+size]
}
