package main

import (
	"bytes"
	"io"
	nettextproto "net/textproto"
	"strings"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-message/textproto"
)

func (part mimePart) section(item *imap.FetchItemBodySection, path []int, messageRoot bool, limits *mimeLimits) ([]byte, error) {
	multipart := strings.HasPrefix(part.media, "multipart/")
	singlePartRoot := messageRoot && len(path) != 0 && !multipart
	if singlePartRoot {
		if path[0] != 1 {
			return nil, nil
		}
		path = path[1:]
		messageRoot = false
	}
	messageSection := item.Specifier == imap.PartSpecifierHeader || item.Specifier == imap.PartSpecifierText
	if !messageRoot && embeddedMessage(part.media) && (len(path) != 0 || messageSection) {
		var result []byte
		_, readable, err := part.withEmbeddedMessage(limits, func(child *mimePart) error {
			var err error
			result, err = child.section(item, path, true, limits)
			return err
		})
		if !readable {
			return nil, err
		}
		return result, nil
	}
	if len(path) == 0 {
		if !messageRoot && messageSection {
			return nil, nil
		}
		return part.readSection(item, singlePartRoot), nil
	}
	if !multipart || path[0] < 1 {
		return nil, nil
	}
	reader := textproto.NewMultipartReader(part.body, part.params["boundary"])
	for index := 1; ; index++ {
		child, err := part.nextPart(reader, limits)
		if err != nil || child == nil {
			return nil, err
		}
		if index == path[0] {
			return child.section(item, path[1:], false, limits)
		}
	}
}

func (part mimePart) readSection(item *imap.FetchItemBodySection, singlePartRoot bool) []byte {
	if item.Specifier == imap.PartSpecifierNone || item.Specifier == imap.PartSpecifierText {
		source := part.body
		if partial := item.Partial; partial != nil {
			if _, err := io.CopyN(io.Discard, source, partial.Offset); err == io.EOF {
				return []byte{}
			} else if err != nil {
				return nil
			}
			if partial.Size >= 0 {
				source = io.LimitReader(source, partial.Size)
			}
		}
		body, err := io.ReadAll(source)
		if err != nil {
			return nil
		}
		return body
	}
	names := item.HeaderFields
	exclude := len(item.HeaderFieldsNot) > 0
	if exclude {
		names = item.HeaderFieldsNot
	}
	keys := make(map[string]struct{}, len(names))
	for _, name := range names {
		keys[nettextproto.CanonicalMIMEHeaderKey(name)] = struct{}{}
	}
	var buf bytes.Buffer
	for field := part.header.Fields(); field.Next(); {
		if singlePartRoot && item.Specifier == imap.PartSpecifierMIME && !strings.HasPrefix(field.Key(), "Content-") {
			continue
		}
		_, listed := keys[field.Key()]
		if len(keys) != 0 && listed == exclude {
			continue
		}
		raw, err := field.Raw()
		if err != nil {
			return nil
		}
		buf.Write(raw)
	}
	buf.WriteString("\r\n")
	return partialBody(buf.Bytes(), item.Partial)
}
