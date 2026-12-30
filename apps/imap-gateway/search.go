package main

import (
	"bufio"
	"bytes"
	"context"
	"io"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
	gomessage "github.com/emersion/go-message"
	"github.com/emersion/go-message/mail"
	"github.com/emersion/go-message/textproto"
)

const (
	maxSearchCriteria    = 64
	maxContentSearch     = 128
	maxDecodedSearchSize = 48 << 20
)

type searchWork struct {
	ctx          context.Context
	session      *session
	contentReads int
	bytes        int
	slot         bool
}

type searchMessage struct {
	selectedMessage
	work     *searchWork
	metadata *headerMetadata
	header   *gomessage.Header
	body     io.Reader
	text     *searchText
}

type searchText struct {
	headers []string
	parts   []string
	bytes   int
}

func (s *session) Search(kind imapserver.NumKind, criteria *imap.SearchCriteria, options *imap.SearchOptions) (*imap.SearchData, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.discardPending()
	if options.ReturnSave {
		return nil, bad("SEARCHRES is unavailable")
	}
	remaining := maxSearchCriteria
	if err := s.selected.prepareSearch(criteria, &remaining, 0); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(s.ctx, contentCommandTimeout)
	defer cancel()
	data, err := s.current(ctx)
	if err != nil {
		return nil, err
	}
	all := imap.SeqSet{{Start: 1, Stop: uint32(s.selected.index.count)}}
	matches, err := s.selected.matching(data, all)
	if err != nil {
		return nil, err
	}
	work := searchWork{ctx: ctx, session: s}
	defer func() {
		if work.slot {
			<-s.mail.mimeWork
		}
	}()

	var seqs imap.SeqSet
	var uids imap.UIDSet
	result := &imap.SearchData{}
	var lastUID imap.UID
	for msg, err := range matches {
		if err != nil {
			return nil, err
		}
		if ctx.Err() != nil {
			return nil, unavailable
		}
		candidate := searchMessage{selectedMessage: msg, work: &work}
		matched, err := candidate.matches(criteria)
		if err != nil {
			return nil, err
		}
		if !matched {
			continue
		}
		var number uint32
		if kind == imapserver.NumKindUID {
			if options.ReturnAll {
				uids.AddNum(msg.UID)
			}
			number = uint32(msg.UID)
		} else {
			if options.ReturnAll {
				seqs.AddNum(msg.seq)
			}
			number = msg.seq
		}
		if result.Count == 0 {
			result.Min = number
		}
		result.Count++
		result.Max = number
		lastUID = msg.UID
	}
	if options.ReturnAll {
		// Up to ten digits and a space for each match.
		if err := s.countMetadata(ctx, lastUID, int(result.Count)*11); err != nil {
			return nil, err
		}
	}
	if work.slot {
		if err := s.checkContentAccess(ctx); err != nil {
			return nil, err
		}
	}
	result.All = seqs
	if kind == imapserver.NumKindUID {
		result.All = uids
	}
	return result, nil
}

func (sel *selection) prepareSearch(criteria *imap.SearchCriteria, remaining *int, depth int) error {
	*remaining -= 1 + len(criteria.SeqNum) + len(criteria.UID) + len(criteria.Header) + len(criteria.Body) +
		len(criteria.Text) + len(criteria.Flag) + len(criteria.NotFlag)
	if *remaining < 0 || depth > maxMIMEDepth {
		return workLimit
	}
	if criteria.ModSeq != nil {
		return bad("CONDSTORE is unavailable")
	}
	for i, set := range criteria.SeqNum {
		criteria.SeqNum[i] = sel.numbers(set).(imap.SeqSet)
	}
	for i, set := range criteria.UID {
		if imap.IsSearchRes(set) {
			return bad("SEARCHRES is unavailable")
		}
		criteria.UID[i] = sel.numbers(set).(imap.UIDSet)
	}
	for i := range criteria.Header {
		criteria.Header[i].Value = strings.ToLower(criteria.Header[i].Value)
	}
	for i, text := range criteria.Text {
		criteria.Text[i] = strings.ToLower(text)
	}
	for i, body := range criteria.Body {
		criteria.Body[i] = strings.ToLower(body)
	}
	for i := range criteria.Not {
		if err := sel.prepareSearch(&criteria.Not[i], remaining, depth+1); err != nil {
			return err
		}
	}
	for i := range criteria.Or {
		for j := range criteria.Or[i] {
			if err := sel.prepareSearch(&criteria.Or[i][j], remaining, depth+1); err != nil {
				return err
			}
		}
	}
	return nil
}

func (msg *searchMessage) matches(criteria *imap.SearchCriteria) (bool, error) {
	for _, set := range criteria.SeqNum {
		if !set.Contains(msg.seq) {
			return false, nil
		}
	}
	for _, set := range criteria.UID {
		if !set.Contains(msg.UID) {
			return false, nil
		}
	}
	if !matchesDate(msg.InternalDate, criteria.Since, criteria.Before) {
		return false, nil
	}
	for _, flag := range criteria.Flag {
		if !hasFlag(msg.Flags, flag) {
			return false, nil
		}
	}
	for _, flag := range criteria.NotFlag {
		if hasFlag(msg.Flags, flag) {
			return false, nil
		}
	}
	if criteria.Larger != 0 || criteria.Smaller != 0 {
		if msg.Size == nil {
			if err := msg.loadMetadata(); err != nil {
				return false, err
			}
		}
		size := *msg.Size
		if (criteria.Larger != 0 && size <= criteria.Larger) || (criteria.Smaller != 0 && size >= criteria.Smaller) {
			return false, nil
		}
	}
	hasSentDate := !criteria.SentSince.IsZero() || !criteria.SentBefore.IsZero()
	if hasSentDate || len(criteria.Header) != 0 {
		if err := msg.load(false); err != nil {
			return false, err
		}
	}
	if hasSentDate {
		header := mail.Header{Header: *msg.header}
		date, err := header.Date()
		if err != nil || !matchesDate(date, criteria.SentSince, criteria.SentBefore) {
			return false, nil
		}
	}
	for _, condition := range criteria.Header {
		matched := false
		for fields := msg.header.FieldsByKey(condition.Key); fields.Next(); {
			value, _ := fields.Text()
			if strings.Contains(strings.ToLower(value), condition.Value) {
				matched = true
				break
			}
		}
		if !matched {
			return false, nil
		}
	}
	for _, exclude := range criteria.Not {
		matched, err := msg.matches(&exclude)
		if err != nil || matched {
			return false, err
		}
	}
	for _, either := range criteria.Or {
		matched, err := msg.matches(&either[0])
		if err != nil {
			return false, err
		}
		if !matched {
			matched, err = msg.matches(&either[1])
			if err != nil || !matched {
				return false, err
			}
		}
	}
	if len(criteria.Body)+len(criteria.Text) == 0 {
		return true, nil
	}
	if err := msg.load(true); err != nil {
		return false, err
	}
	if msg.text == nil {
		msg.text = &searchText{}
		if err := msg.text.collect(*msg.header, msg.body, "", 1, &mimeLimits{}); err != nil {
			return false, err
		}
	}
	for _, query := range criteria.Body {
		if !containsSearchText(msg.text.parts, query) {
			return false, nil
		}
	}
	for _, query := range criteria.Text {
		if !containsSearchText(msg.text.headers, query) && !containsSearchText(msg.text.parts, query) {
			return false, nil
		}
	}
	return true, nil
}

func (work *searchWork) admitTransfer() error {
	if work.slot {
		return nil
	}
	select {
	case work.session.mail.mimeWork <- struct{}{}:
		work.slot = true
		return nil
	default:
		return no("LIMIT", "Too many message transfers. Try again shortly.")
	}
}

func (msg *searchMessage) loadMetadata() error {
	if msg.metadata != nil {
		return nil
	}
	work := msg.work
	if err := work.admitTransfer(); err != nil {
		return err
	}
	headers, err := work.session.messageHeaders(work.ctx, []imap.UID{msg.UID})
	if err != nil {
		return err
	}
	work.bytes += len(headers[0].Header)
	if work.bytes > maxCommandMIMEBytes {
		return workLimit
	}
	msg.metadata = &headers[0]
	msg.Size = msg.metadata.Size
	return nil
}

func (msg *searchMessage) load(fullContent bool) error {
	if msg.body != nil || (!fullContent && msg.header != nil) {
		return nil
	}
	work := msg.work
	if fullContent && (work.contentReads >= maxContentSearch || (msg.Size != nil && *msg.Size > int64(maxCommandMIMEBytes-work.bytes))) {
		return workLimit
	}
	var raw []byte
	if fullContent {
		if err := work.admitTransfer(); err != nil {
			return err
		}
		var err error
		raw, err = work.session.messageContent(work.ctx, msg.UID, 0)
		if err != nil {
			return err
		}
		work.bytes += len(raw)
		if work.bytes > maxCommandMIMEBytes {
			return workLimit
		}
	} else {
		if err := msg.loadMetadata(); err != nil {
			return err
		}
		raw = msg.metadata.Header
	}
	reader := bufio.NewReader(bytes.NewReader(raw))
	header, err := textproto.ReadHeader(reader)
	if err != nil && err != io.EOF {
		return invalidMIME
	}
	if err := (&mimeLimits{}).check(header, 1); err != nil {
		return err
	}
	msg.header = &gomessage.Header{Header: header}
	if fullContent {
		work.contentReads++
		size := int64(len(raw))
		msg.Size = &size
		msg.body = reader
	}
	return nil
}

func (text *searchText) collect(header gomessage.Header, body io.Reader, parent string, depth int, limits *mimeLimits) error {
	if err := limits.check(header.Header, depth); err != nil {
		return err
	}
	for fields := header.Fields(); fields.Next(); {
		value, _ := fields.Text()
		line := strings.ToLower(fields.Key() + ": " + value)
		text.bytes += len(line)
		if text.bytes > maxDecodedSearchSize {
			return workLimit
		}
		text.headers = append(text.headers, line)
	}
	media, params := mediaType(header, parent)
	if strings.HasPrefix(media, "multipart/") {
		reader := textproto.NewMultipartReader(body, params["boundary"])
		for {
			part, err := reader.NextPart()
			if err != nil {
				return nil
			}
			if err := text.collect(gomessage.Header{Header: part.Header}, part, media, depth+1, limits); err != nil {
				return err
			}
		}
	}
	if !embeddedMessage(media) && !strings.HasPrefix(media, "text/") {
		return nil
	}
	entity, _ := gomessage.New(header, body)
	if entity == nil {
		return nil
	}
	if embeddedMessage(media) {
		reader := bufio.NewReader(entity.Body)
		embedded, err := textproto.ReadHeader(reader)
		if err != nil {
			return nil
		}
		return text.collect(gomessage.Header{Header: embedded}, reader, "", depth+1, limits)
	}
	remaining := maxDecodedSearchSize - text.bytes
	value, _ := io.ReadAll(io.LimitReader(entity.Body, int64(remaining)+1))
	if len(value) > remaining {
		return workLimit
	}
	lower := strings.ToLower(string(value))
	text.bytes += len(lower)
	if text.bytes > maxDecodedSearchSize {
		return workLimit
	}
	text.parts = append(text.parts, lower)
	return nil
}

func containsSearchText(values []string, query string) bool {
	if query == "" {
		return true
	}
	for _, value := range values {
		if strings.Contains(value, query) {
			return true
		}
	}
	return false
}

func matchesDate(date, since, before time.Time) bool {
	day := time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, time.UTC)
	return (since.IsZero() || !day.Before(since)) && (before.IsZero() || day.Before(before))
}
