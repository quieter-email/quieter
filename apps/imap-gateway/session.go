package main

import (
	"context"
	"errors"
	"io"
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
}

type selection struct {
	folder   string
	readOnly bool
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
	if s.token != "" {
		_ = s.mail.call(context.WithoutCancel(s.ctx), request{Operation: "logout", SessionToken: s.token}, nil)
	}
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
		return unavailable
	}
	s.token = result.SessionToken
	return nil
}

func (s *session) call(ctx context.Context, input request, output any) error {
	input.SessionToken = s.token
	return s.commandError(s.mail.call(ctx, input, output))
}

func (s *session) commandError(err error) error {
	if errors.Is(err, revoked) {
		_ = s.conn.Bye("Mailbox access ended. Sign in again.")
		return no("AUTHENTICATIONFAILED", "Mailbox access ended")
	}
	return err
}

func (s *session) folderSnapshot(ctx context.Context, name string, previous *snapshot) (snapshot, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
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
			data = page.snapshot
		} else {
			if !data.sameVersion(page.snapshot) {
				return snapshot{}, no("CANNOT", "The mailbox changed. Refresh the folder.")
			}
			if len(data.Messages)+len(page.Messages) > maxFolderSize {
				return snapshot{}, no("LIMIT", "Folder exceeds the gateway selection limit")
			}
			data.Messages = append(data.Messages, page.Messages...)
		}
		if page.NextAfterUID == 0 {
			return data, nil
		}
		if len(data.Messages) >= maxFolderSize {
			return snapshot{}, no("LIMIT", "Folder exceeds the gateway selection limit")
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
		var mask int
		for _, flag := range msg.Flags {
			index := slices.Index(projectedFlags[:], flag)
			if index < 0 || mask&(1<<index) != 0 {
				return unavailable
			}
			mask |= 1 << index
		}
		msg.Flags = projectedFlagSets[mask]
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
	name = canonicalFolder(name)
	data, err := s.folderSnapshot(s.ctx, name, nil)
	if err != nil {
		return nil, err
	}
	permanent := data.writableFlags()
	readOnly := options.ReadOnly || data.ReadOnly
	response := &imap.SelectData{UIDNext: data.UIDNext, UIDValidity: data.UIDValidity,
		ReadOnly: readOnly, NumMessages: uint32(len(data.Messages)), Flags: slices.Clone(permanent)}
	if !readOnly {
		response.PermanentFlags = permanent
	}
	for i, msg := range data.Messages {
		if response.FirstUnseenSeqNum == 0 && !hasFlag(msg.Flags, imap.FlagSeen) {
			response.FirstUnseenSeqNum = uint32(i + 1)
		}
		for _, flag := range msg.Flags {
			if !hasFlag(response.Flags, flag) {
				response.Flags = append(response.Flags, flag)
			}
		}
	}
	s.selected = &selection{folder: name, readOnly: readOnly, snapshot: data}
	return response, nil
}

func (data snapshot) writableFlags() []imap.Flag {
	if data.PermanentFlags != nil {
		return *data.PermanentFlags
	}
	return []imap.Flag{imap.FlagSeen}
}

func (s *session) Unselect() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.selected = nil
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
	data, err := s.folderSnapshot(ctx, s.selected.folder, &s.selected.snapshot)
	if err != nil {
		return snapshot{}, err
	}
	if err := s.checkUIDValidity(data); err != nil {
		return snapshot{}, err
	}
	if err := s.checkWriteAccess(!data.ReadOnly); err != nil {
		return snapshot{}, err
	}
	return data, nil
}

func (s *session) checkContentAccess(ctx context.Context) error {
	if s.selected.folder == "Drafts" {
		_, err := s.current(ctx)
		return err
	}
	revision, err := s.revision(ctx)
	if err != nil || revision.CanWrite == nil {
		return err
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
	next, err := s.current(ctx)
	if err != nil {
		return err
	}
	if err := s.selected.reconcile(w, next, allowExpunge); err != nil {
		// A partial update may have changed the sequence numbers the client sees.
		_ = s.peer.Close()
		return err
	}
	return nil
}

func (folder *selection) reconcile(w *imapserver.UpdateWriter, next snapshot, allowExpunge bool) error {
	var vanished []uint32
	var changed []uint32
	kept := make([]message, 0, len(next.Messages))
	latest := 0
	for i, prior := range folder.Messages {
		for latest < len(next.Messages) && next.Messages[latest].UID < prior.UID {
			latest++
		}
		if latest >= len(next.Messages) || next.Messages[latest].UID != prior.UID {
			vanished = append(vanished, uint32(i+1))
			if !allowExpunge {
				kept = append(kept, prior)
			}
			continue
		}
		msg := next.Messages[latest]
		if !sameFlags(prior.Flags, msg.Flags) {
			changed = append(changed, uint32(len(kept)+1))
		}
		kept = append(kept, msg)
		latest++
	}
	if allowExpunge {
		for _, seq := range slices.Backward(vanished) {
			if err := w.WriteExpunge(seq); err != nil {
				return err
			}
		}
	}
	if allowExpunge || len(vanished) == 0 {
		previousCount := len(kept)
		kept = append(kept, next.Messages[latest:]...)
		if len(kept) != previousCount {
			if err := w.WriteNumMessages(uint32(len(kept))); err != nil {
				return err
			}
		}
	} else {
		next.Revision = ""
	}
	for _, seq := range changed {
		msg := kept[seq-1]
		if err := w.WriteMessageFlags(seq, msg.UID, msg.Flags); err != nil {
			return err
		}
	}
	next.Messages = kept
	folder.snapshot = next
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
	data, err := s.folderSnapshot(s.ctx, name, nil)
	if err != nil {
		return nil, err
	}
	status := &imap.StatusData{Mailbox: name}
	if options.NumMessages {
		n := uint32(len(data.Messages))
		status.NumMessages = &n
	}
	if options.NumUnseen {
		var n uint32
		for _, msg := range data.Messages {
			if !hasFlag(msg.Flags, imap.FlagSeen) {
				n++
			}
		}
		status.NumUnseen = &n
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
		if !set.Dynamic() || len(sel.Messages) == 0 {
			return set
		}
		var resolved imap.SeqSet
		last := uint32(len(sel.Messages))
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
		if !set.Dynamic() || len(sel.Messages) == 0 {
			return set
		}
		var resolved imap.UIDSet
		last := sel.Messages[len(sel.Messages)-1].UID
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
