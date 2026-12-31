package main

import (
	"context"
	"errors"
	"io"
	"log"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
	"github.com/emersion/go-sasl"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"
)

const idleRecheck = 10 * time.Second

type session struct {
	ctx    context.Context
	conn   *imapserver.Conn
	mail   *backend
	limits *admission
	peer   *admittedConn
	token  string

	// IDLE runs on a separate goroutine. Commands otherwise run serially.
	mu       sync.Mutex
	selected *selection
	pending  *messageIndex

	// Download counting. What was sent comes from the connection itself.
	readBytes    int64
	countedBytes int64
	mayDownload  bool
}

type selection struct {
	folder   string
	readOnly bool
	// Retain the latest backend view while the client still uses pre-EXPUNGE sequences.
	latest *snapshot
	snapshot
}

var (
	_ imapserver.SessionMove        = (*session)(nil)
	_ imapserver.SessionSASL        = (*session)(nil)
	_ imapserver.SessionNamespace   = (*session)(nil)
	_ imapserver.SessionAppendLimit = (*session)(nil)
)

func (s *session) Close() error {
	defer s.limits.sessions.Done()
	s.mu.Lock()
	s.clearSelection()
	s.discardPending()
	s.mu.Unlock()
	if s.token != "" {
		_ = s.peer.Close()
		return s.Logout()
	}
	return nil
}

func (s *session) Logout() error {
	if s.token == "" {
		return nil
	}
	var result struct{ Revoked bool }
	err := s.mail.call(context.WithoutCancel(s.ctx), request{Operation: "logout", SessionToken: s.token, Bytes: s.uncountedBytes()}, &result)
	if err != nil || !result.Revoked {
		if err == nil {
			reportFailure("logout", "revocation-unconfirmed", 0)
		}
		log.Print("IMAP session revocation was not confirmed")
		return unavailable
	}
	s.token = ""
	return nil
}

func (s *session) AuthenticateMechanisms() []string { return []string{"PLAIN"} }

func (s *session) Authenticate(mech string) (sasl.Server, error) {
	if mech != "PLAIN" {
		return nil, no("CANNOT", "Authentication mechanism is unavailable")
	}
	server := sasl.NewPlainServer(func(identity, username, password string) error {
		if identity != "" {
			lower := cases.Lower(language.Und)
			// Match the backend's JavaScript trim, including BOM and excluding NEL.
			space := func(r rune) bool { return (unicode.IsSpace(r) && r != '\u0085') || r == '\uFEFF' }
			if lower.String(strings.TrimFunc(identity, space)) != lower.String(strings.TrimFunc(username, space)) {
				if err := s.checkLoginBudget(); err != nil {
					return err
				}
				return imapserver.ErrAuthFailed
			}
		}
		return s.Login(username, password)
	})
	return plainServer{Server: server}, nil
}

type plainServer struct{ sasl.Server }

func (s plainServer) Next(response []byte) ([]byte, bool, error) {
	challenge, done, err := s.Server.Next(response)
	var status *imap.Error
	if err != nil && !errors.As(err, &status) {
		return nil, false, bad("Malformed PLAIN authentication response")
	}
	return challenge, done, err
}

func (s *session) checkLoginBudget() error {
	if !s.limits.authenticate(s.peer.ip) {
		return no("LIMIT", "Too many authentication attempts. Try again shortly.")
	}
	return nil
}

func (s *session) Login(username, password string) error {
	if err := s.checkLoginBudget(); err != nil {
		return err
	}
	if len(username) == 0 || len(username) > 320 || len(password) == 0 || len(password) > 512 {
		return imapserver.ErrAuthFailed
	}
	var result struct{ SessionToken string }
	if err := s.mail.call(s.ctx, request{Operation: "login", Username: username, Password: password}, &result); err != nil {
		return err
	}
	if result.SessionToken == "" || len(result.SessionToken) > 512 {
		reportFailure("login", "invalid-session", 0)
		return unavailable
	}
	s.token = result.SessionToken
	return nil
}

func (s *session) call(ctx context.Context, input request, output any) error {
	input.SessionToken = s.token
	return s.commandError(s.mail.call(ctx, input, output))
}

const (
	// One more megabyte at most is sent before the service is asked again.
	countIntervalBytes = 1_000_000
	// Reading stored mail costs something even when little of it is sent.
	messageReadBytes = 16_000
	headerReadBytes  = 4_000
)

func (s *session) uncountedBytes() int64 {
	return s.peer.sent.Load() + s.readBytes - s.countedBytes
}

// The service limits downloads and has to allow the first one of a connection.
// It counts what was sent already, so a refusal never loses anything.
func (s *session) countDownloads(ctx context.Context) error {
	bytes := s.uncountedBytes()
	if s.mayDownload && bytes < countIntervalBytes {
		return nil
	}
	err := s.call(ctx, request{Operation: "usage", Bytes: max(bytes, 1)}, nil)
	s.mayDownload = err == nil
	if err == nil || err == error(downloadLimit) {
		s.countedBytes += bytes
	}
	return err
}

func (s *session) commandError(err error) error {
	if errors.Is(err, revoked) {
		_ = s.conn.Bye("Mailbox access ended. Sign in again.")
		return no("AUTHENTICATIONFAILED", "Mailbox access ended")
	}
	return err
}

func (s *session) folderSnapshot(ctx context.Context, name string, previous *snapshot) (snapshot, error) {
	// Each page has a request deadline, and the cursor must advance.
	var data snapshot
	input := request{Operation: "snapshotPage", Folder: name}
	var after imap.UID
	for {
		var page snapshotPage
		if err := s.call(ctx, input, &page); err != nil {
			return snapshot{}, err
		}
		if err := page.validate(after); err != nil {
			return snapshot{}, err
		}
		if input.Cursor == nil {
			if previous != nil && previous.sameVersion(page.snapshot) {
				return *previous, nil
			}
			if previous != nil && previous == s.selected.latest {
				previous.index.close()
				s.selected.latest = nil
			}
			data = page.snapshot
			data.index = new(messageIndex)
			s.pending = data.index
		} else {
			if !data.sameVersion(page.snapshot) {
				return snapshot{}, no("CANNOT", "The mailbox changed. Refresh the folder.")
			}
		}
		if err := data.index.appendPage(page.Messages); err != nil {
			return snapshot{}, err
		}
		if page.NextAfterUID == 0 {
			return data, nil
		}
		after = page.NextAfterUID
		input.Cursor = &snapshotCursor{AfterUID: after, Revision: data.Revision}
	}
}

func (data snapshot) sameVersion(other snapshot) bool {
	return data.Revision == other.Revision && data.UIDValidity == other.UIDValidity &&
		data.UIDNext == other.UIDNext && data.ReadOnly == other.ReadOnly &&
		slices.Equal(data.writableFlags(), other.writableFlags())
}

var projectedFlags = [...]imap.Flag{imap.FlagAnswered, imap.FlagDeleted, imap.FlagFlagged, imap.FlagSeen, imap.FlagDraft}

var projectedFlagSets = func() [1 << len(projectedFlags)][]imap.Flag {
	var sets [1 << len(projectedFlags)][]imap.Flag
	for mask := range sets {
		for i, flag := range projectedFlags {
			if mask&(1<<i) != 0 {
				sets[mask] = append(sets[mask], flag)
			}
		}
	}
	return sets
}()

func (page snapshotPage) validate(after imap.UID) error {
	if page.UIDValidity == 0 || page.UIDNext == 0 || page.Revision == "" ||
		page.Messages == nil || len(page.Messages) > snapshotPageSize {
		return unavailable
	}
	prev := after
	for i := range page.Messages {
		msg := &page.Messages[i]
		if msg.UID <= prev || msg.UID >= page.UIDNext || msg.InternalDate.IsZero() ||
			(msg.Size != nil && *msg.Size < 0) || len(msg.Flags) > len(projectedFlags) {
			return unavailable
		}
		prev = msg.UID
	}
	if (after != 0 && len(page.Messages) == 0) ||
		(page.NextAfterUID != 0 && (len(page.Messages) != snapshotPageSize || page.NextAfterUID != prev)) {
		return unavailable
	}
	if page.PermanentFlags != nil && !validFlags(*page.PermanentFlags) {
		return unavailable
	}
	return nil
}

func validFlags(flags []imap.Flag) bool {
	if len(flags) > 32 {
		return false
	}
	for _, flag := range flags {
		value := strings.TrimPrefix(string(flag), "\\")
		if len(value) == 0 || len(value) > 64 || strings.ContainsAny(value, "(){ %*\"\\]") ||
			strings.IndexFunc(value, func(r rune) bool { return r < 0x21 || r >= 0x7f }) >= 0 {
			return false
		}
	}
	return true
}

func canonicalFolder(folder string) string {
	if strings.EqualFold(folder, "INBOX") {
		return "INBOX"
	}
	return folder
}

func (s *session) Select(name string, options *imap.SelectOptions) (*imap.SelectData, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.discardPending()
	name = canonicalFolder(name)
	data, err := s.folderSnapshot(s.ctx, name, nil)
	if err != nil {
		return nil, err
	}
	permanent := data.writableFlags()
	readOnly := options.ReadOnly || data.ReadOnly
	response := &imap.SelectData{UIDNext: data.UIDNext, UIDValidity: data.UIDValidity,
		ReadOnly: readOnly, NumMessages: uint32(data.index.count), Flags: slices.Clone(permanent)}
	if !readOnly {
		response.PermanentFlags = permanent
	}
	for i := range data.index.count {
		record, err := data.index.at(i, false)
		if err != nil {
			return nil, err
		}
		flags := projectedFlagSets[byte(record.DateFlags)]
		if response.FirstUnseenSeqNum == 0 && !hasFlag(flags, imap.FlagSeen) {
			response.FirstUnseenSeqNum = uint32(i + 1)
		}
		for _, flag := range flags {
			if !hasFlag(response.Flags, flag) {
				response.Flags = append(response.Flags, flag)
			}
		}
	}
	s.clearSelection()
	s.selected = &selection{folder: name, readOnly: readOnly, snapshot: data}
	return response, nil
}

func (data snapshot) writableFlags() []imap.Flag {
	if data.PermanentFlags != nil {
		return *data.PermanentFlags
	}
	return []imap.Flag{imap.FlagSeen}
}

func (s *session) clearSelection() {
	if s.selected != nil {
		s.selected.index.close()
		if s.selected.latest != nil {
			s.selected.latest.index.close()
		}
		s.selected = nil
	}
}

func (s *session) discardPending() {
	if s.pending != nil && (s.selected == nil || s.pending != s.selected.index) {
		s.pending.close()
	}
	s.pending = nil
}

func (s *session) Unselect() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.clearSelection()
	return nil
}

type mailboxRevision struct {
	Revision string
	CanWrite *bool
}

func (s *session) revision(ctx context.Context) (mailboxRevision, error) {
	var result mailboxRevision
	if err := s.call(ctx, request{Operation: "revision"}, &result); err != nil {
		return mailboxRevision{}, err
	}
	if result.Revision == "" {
		return mailboxRevision{}, unavailable
	}
	return result, nil
}

func (s *session) checkWriteAccess(canWrite bool) error {
	if !canWrite && (!s.selected.readOnly || s.selected.folder == "Drafts") {
		_ = s.conn.Bye("Mailbox permissions changed. Reconnect to refresh the folder.")
		return readOnly
	}
	return nil
}

func (s *session) current(ctx context.Context) (snapshot, error) {
	previous := s.selected.latest
	if previous == nil {
		previous = &s.selected.snapshot
	}
	data, err := s.folderSnapshot(ctx, s.selected.folder, previous)
	if err != nil {
		return snapshot{}, err
	}
	if err := s.checkUIDValidity(data); err != nil {
		return snapshot{}, err
	}
	if err := s.checkWriteAccess(!data.ReadOnly); err != nil {
		return snapshot{}, err
	}
	if data.index != s.selected.index {
		s.selected.latest = &data
		s.pending = nil
	}
	return data, nil
}

func (s *session) checkContentAccess(ctx context.Context) error {
	revision, err := s.revision(ctx)
	if err != nil {
		return err
	}
	if revision.CanWrite == nil {
		return unavailable
	}
	return s.checkWriteAccess(*revision.CanWrite)
}

func (s *session) checkUIDValidity(data snapshot) error {
	if data.UIDValidity != s.selected.UIDValidity || data.UIDNext < s.selected.UIDNext {
		_ = s.conn.Bye("Folder identifiers changed. Reconnect to refresh the folder.")
		return unavailable
	}
	return nil
}

func (s *session) Poll(w *imapserver.UpdateWriter, allowExpunge bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.discardPending()
	err := s.refresh(s.ctx, w, allowExpunge)
	var response *imap.Error
	// This hook runs after a command succeeds. A transient update failure must not discard its tagged reply.
	if s.ctx.Err() == nil && errors.As(err, &response) {
		return nil
	}
	return err
}

func (s *session) Idle(w *imapserver.UpdateWriter, stop <-chan struct{}) error {
	ctx, cancel := context.WithCancel(s.ctx)
	defer cancel()
	go func() {
		select {
		case <-stop:
			cancel()
		case <-ctx.Done():
		}
	}()

	// Desynchronize connections across service replicas without a separate timer per check.
	interval := idleRecheck + time.Duration(time.Now().UnixNano()%int64(2*time.Second))
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	var failedChecks int
	for {
		s.mu.Lock()
		err := s.refresh(ctx, w, true)
		s.discardPending()
		s.mu.Unlock()
		if ctx.Err() != nil {
			return nil
		}
		var response *imap.Error
		if err == nil {
			failedChecks = 0
		} else if !errors.As(err, &response) {
			return err
		} else {
			failedChecks++
			if failedChecks >= 3 {
				_ = s.conn.Bye("Mailbox access could not be verified. Reconnect to try again.")
				return nil
			}
		}
		select {
		case <-ticker.C:
		case <-ctx.Done():
			return nil
		}
	}
}

func (s *session) refresh(ctx context.Context, w *imapserver.UpdateWriter, allowExpunge bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	revision, err := s.revision(ctx)
	if err != nil {
		return err
	}
	if s.selected == nil {
		return nil
	}
	if revision.CanWrite != nil {
		if err := s.checkWriteAccess(*revision.CanWrite); err != nil {
			return err
		}
	}
	if revision.Revision == s.selected.Revision && s.selected.folder != "Drafts" &&
		(s.selected.readOnly || revision.CanWrite != nil) {
		return nil
	}
	latest := s.selected.latest
	if latest == nil || latest.Revision != revision.Revision || revision.CanWrite == nil || latest.ReadOnly == *revision.CanWrite {
		next, err := s.current(ctx)
		if err != nil {
			return err
		}
		latest = &next
	}
	if err := s.selected.reconcile(w, *latest, allowExpunge); err != nil {
		// A partial update may have changed the sequence numbers the client sees.
		_ = s.peer.Close()
		return err
	}
	return nil
}

func (folder *selection) reconcile(w *imapserver.UpdateWriter, next snapshot, allowExpunge bool) error {
	if folder.index == next.index {
		return nil
	}
	// New UIDs are always appended. Keep old sequence numbers until the client
	// can receive EXPUNGE, even if another command already sees newer flags.
	survivors := 0
	for i := range folder.index.count {
		prior, err := folder.index.at(i, false)
		if err != nil {
			return err
		}
		var msg *indexRecord
		if survivors < next.index.count {
			msg, err = next.index.at(survivors, false)
			if err != nil {
				return err
			}
		}
		if msg == nil || msg.UID != prior.UID {
			if allowExpunge {
				if err := w.WriteExpunge(uint32(survivors + 1)); err != nil {
					return err
				}
			}
			continue
		}
		seq := i + 1
		if allowExpunge {
			seq = survivors + 1
		}
		if byte(prior.DateFlags) != byte(msg.DateFlags) {
			if err := w.WriteMessageFlags(uint32(seq), msg.UID, projectedFlagSets[byte(msg.DateFlags)]); err != nil {
				return err
			}
			if !allowExpunge {
				dst, err := folder.index.at(i, true)
				if err != nil {
					return err
				}
				*dst = *msg
			}
		}
		survivors++
	}
	if !allowExpunge && survivors != folder.index.count {
		folder.Revision = ""
		return nil
	}
	if survivors < next.index.count {
		if err := w.WriteNumMessages(uint32(next.index.count)); err != nil {
			return err
		}
	}
	folder.index.close()
	folder.snapshot = next
	folder.latest = nil
	return nil
}

func (s *session) List(w *imapserver.ListWriter, ref string, patterns []string, options *imap.ListOptions) error {
	var data struct{ Folders []folder }
	if err := s.call(s.ctx, request{Operation: "folders"}, &data); err != nil {
		return err
	}
	if len(data.Folders) > 32 || len(patterns) > 32 {
		return workLimit
	}
	if len(patterns) == 0 {
		return w.WriteList(&imap.ListData{Attrs: []imap.MailboxAttr{imap.MailboxAttrNoSelect}})
	}
	for _, pattern := range patterns {
		if len(ref)+len(pattern) > 512 {
			return bad("LIST pattern is too long")
		}
	}
	for _, f := range data.Folders {
		if len(f.Name) == 0 || len(f.Name) > 256 || strings.ContainsAny(f.Name, "\r\n\x00") {
			return unavailable
		}
		if (options.SelectSubscribed && !f.Subscribed) || (options.SelectSpecialUse && f.SpecialUse == "") {
			continue
		}
		if !slices.ContainsFunc(patterns, func(p string) bool { return listMatch(f.Name, ref+p) }) {
			continue
		}
		list := &imap.ListData{Mailbox: f.Name}
		switch f.SpecialUse {
		case imap.MailboxAttrArchive, imap.MailboxAttrSent, imap.MailboxAttrJunk, imap.MailboxAttrTrash, imap.MailboxAttrDrafts:
			list.Attrs = append(list.Attrs, f.SpecialUse)
		}
		if options.ReturnChildren {
			list.Attrs = append(list.Attrs, imap.MailboxAttrHasNoChildren)
		}
		if (options.ReturnSubscribed || options.SelectSubscribed) && f.Subscribed {
			list.Attrs = append(list.Attrs, imap.MailboxAttrSubscribed)
		}
		if options.ReturnStatus != nil {
			var err error
			list.Status, err = s.Status(f.Name, options.ReturnStatus)
			if err != nil {
				return err
			}
		}
		if err := w.WriteList(list); err != nil {
			return err
		}
	}
	return nil
}

func listMatch(name, pattern string) bool {
	if name == "INBOX" {
		pattern = strings.ToUpper(pattern)
	}
	pattern = regexp.QuoteMeta(pattern)
	pattern = strings.NewReplacer(`\*`, ".*", "%", ".*").Replace(pattern)
	matched, _ := regexp.MatchString("^"+pattern+"$", name)
	return matched
}

func (s *session) Status(name string, options *imap.StatusOptions) (*imap.StatusData, error) {
	name = canonicalFolder(name)
	var data struct {
		UIDValidity      uint32
		UIDNext          imap.UID
		Messages, Unseen *uint32
	}
	if err := s.call(s.ctx, request{Operation: "status", Folder: name}, &data); err != nil {
		return nil, err
	}
	if data.UIDValidity == 0 || data.UIDNext == 0 || data.Messages == nil || data.Unseen == nil || *data.Unseen > *data.Messages || *data.Messages >= uint32(data.UIDNext) {
		return nil, unavailable
	}
	status := &imap.StatusData{Mailbox: name}
	if options.NumMessages {
		status.NumMessages = data.Messages
	}
	if options.NumUnseen {
		status.NumUnseen = data.Unseen
	}
	if options.NumRecent {
		status.NumRecent = new(uint32)
	}
	if options.UIDValidity {
		status.UIDValidity = data.UIDValidity
	}
	if options.UIDNext {
		status.UIDNext = data.UIDNext
	}
	if options.AppendLimit {
		limit := s.AppendLimit()
		status.AppendLimit = &limit
	}
	if options.NumDeleted || options.DeletedStorage || options.Size || options.HighestModSeq {
		return nil, bad("Unsupported STATUS item")
	}
	return status, nil
}

func (s *session) Namespace() (*imap.NamespaceData, error) {
	if _, err := s.revision(s.ctx); err != nil {
		return nil, err
	}
	return &imap.NamespaceData{Personal: []imap.NamespaceDescriptor{{}}}, nil
}

func (s *session) Create(string, *imap.CreateOptions) error {
	return no("CANNOT", "Folders are managed by Quieter")
}
func (s *session) Delete(string) error { return no("CANNOT", "Folders are managed by Quieter") }
func (s *session) Rename(string, string, *imap.RenameOptions) error {
	return no("CANNOT", "Folders are managed by Quieter")
}

func (s *session) Subscribe(folder string) error   { return s.subscribe(folder, true) }
func (s *session) Unsubscribe(folder string) error { return s.subscribe(folder, false) }

func (s *session) subscribe(folder string, subscribed bool) error {
	var response struct{}
	return s.call(s.ctx, request{Operation: "subscribe", Folder: canonicalFolder(folder), Subscribed: &subscribed}, &response)
}

func (s *session) AppendLimit() uint32 { return maxAppendBytes }

func (s *session) Append(folder string, literal imap.LiteralReader, options *imap.AppendOptions) (*imap.AppendData, error) {
	size := literal.Size()
	if size > maxAppendBytes {
		return nil, tooBig
	}
	if size <= 0 {
		return nil, bad("Expected a message literal")
	}
	select {
	case s.mail.uploads <- struct{}{}:
		defer func() { <-s.mail.uploads }()
	default:
		return nil, no("LIMIT", "Too many message uploads. Try again shortly.")
	}
	raw := make([]byte, size)
	if _, err := io.ReadFull(literal, raw); err != nil {
		return nil, no("UNAVAILABLE", "Message upload did not finish")
	}
	if err := options.CheckTerminator(); err != nil {
		return nil, err
	}
	select {
	case s.mail.mimeWork <- struct{}{}:
		defer func() { <-s.mail.mimeWork }()
	default:
		return nil, no("LIMIT", "Too many message transfers. Try again shortly.")
	}
	data, err := s.mail.append(s.ctx, s.token, canonicalFolder(folder), raw, options)
	if err != nil {
		return nil, s.commandError(err)
	}
	if data.UIDValidity == 0 || data.UID == 0 {
		return nil, unavailable
	}
	return &data, nil
}

func hasFlag(flags []imap.Flag, flag imap.Flag) bool {
	return slices.ContainsFunc(flags, func(available imap.Flag) bool { return strings.EqualFold(string(available), string(flag)) })
}

func sameFlags(a, b []imap.Flag) bool {
	if len(a) != len(b) {
		return false
	}
	for _, flag := range a {
		if !hasFlag(b, flag) {
			return false
		}
	}
	return true
}

func canonicalFlags(flags []imap.Flag) []imap.Flag {
	canonical := make([]imap.Flag, 0, len(flags))
	for _, flag := range flags {
		for _, standard := range []imap.Flag{imap.FlagSeen, imap.FlagAnswered, imap.FlagFlagged, imap.FlagDeleted, imap.FlagDraft} {
			if strings.EqualFold(string(flag), string(standard)) {
				flag = standard
				break
			}
		}
		canonical = append(canonical, flag)
	}
	return canonical
}

func (sel *selection) numbers(set imap.NumSet) imap.NumSet {
	switch set := set.(type) {
	case imap.SeqSet:
		if !set.Dynamic() || sel.index.count == 0 {
			return set
		}
		var resolved imap.SeqSet
		last := uint32(sel.index.count)
		for _, r := range set {
			start, stop := r.Start, r.Stop
			if start == 0 {
				start = last
			}
			if stop == 0 {
				stop = last
			}
			resolved.AddRange(start, stop)
		}
		return resolved
	case imap.UIDSet:
		if !set.Dynamic() || sel.index.count == 0 {
			return set
		}
		var resolved imap.UIDSet
		last := sel.index.lastUID
		for _, r := range set {
			start, stop := r.Start, r.Stop
			if start == 0 {
				start = last
			}
			if stop == 0 {
				stop = last
			}
			resolved.AddRange(start, stop)
		}
		return resolved
	}
	return set
}

func matchesNumber(set imap.NumSet, seq uint32, uid imap.UID) bool {
	switch set := set.(type) {
	case imap.SeqSet:
		return set.Contains(seq)
	case imap.UIDSet:
		return set.Contains(uid)
	}
	return false
}
