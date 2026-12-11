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

type mimeLimits struct {
	parts int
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
			return no("LIMIT", "Message exceeds the header size limit")
		}
	}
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

func structure(rawHeader textproto.Header, body io.Reader, parent string, depth int, limits *mimeLimits) (imap.BodyStructure, error) {
	if err := limits.check(rawHeader, depth); err != nil {
		return nil, err
	}
	header := gomessage.Header{Header: rawHeader}
	media, params := mediaType(header, parent)
	primary, subtype, _ := strings.Cut(media, "/")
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
		counter := &countedBody{Reader: body}
		out := &imap.BodyStructureMultiPart{Subtype: subtype, Extended: &imap.BodyStructureMultiPartExt{
			Params: params, Disposition: disposition, Language: languages, Location: location,
		}}
		reader := textproto.NewMultipartReader(counter, params["boundary"])
		for {
			part, err := reader.NextPart()
			if err != nil {
				break
			}
			child, err := structure(part.Header, part, media, depth+1, limits)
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
		Type: primary, Subtype: subtype, Params: params, ID: header.Get("Content-ID"),
		Description: header.Get("Content-Description"), Encoding: header.Get("Content-Transfer-Encoding"),
		Extended: &imap.BodyStructureSinglePartExt{Disposition: disposition, Language: languages, Location: location},
	}
	if part.Encoding == "" {
		part.Encoding = "7bit"
	}
	counter := &countedBody{Reader: body, countLines: primary == "text"}
	if embeddedMessage(media) {
		entity, err := gomessage.New(header, counter)
		if err != nil {
			_, _ = io.Copy(io.Discard, counter)
			return opaqueBodyStructure(counter.size), nil
		}
		decoded := &countedBody{Reader: entity.Body, countLines: true}
		reader := bufio.NewReader(decoded)
		embedded, err := textproto.ReadHeader(reader)
		if err != nil {
			_, _ = io.Copy(io.Discard, counter)
			return opaqueBodyStructure(counter.size), nil
		}
		child, err := structure(embedded, reader, "", depth+1, limits)
		if err != nil {
			return nil, err
		}
		_, decodeErr := io.Copy(io.Discard, reader)
		_, _ = io.Copy(io.Discard, counter)
		if decodeErr != nil {
			return opaqueBodyStructure(counter.size), nil
		}
		part.MessageRFC822 = &imap.BodyStructureMessageRFC822{
			Envelope: imapserver.ExtractEnvelope(embedded), BodyStructure: child, NumLines: decoded.lines,
		}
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
	size       uint32
	lines      int64
}

func (r *countedBody) Read(buf []byte) (int, error) {
	n, err := r.Reader.Read(buf)
	r.size += uint32(n)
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
