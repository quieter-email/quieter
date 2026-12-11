package main

import (
	"context"
	"slices"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
)

type selectedMessage struct {
	seq uint32
	message
}

func (sel *selection) matching(data snapshot, set imap.NumSet, limit int) ([]selectedMessage, error) {
	if imap.IsSearchRes(set) {
		return nil, bad("SEARCHRES is unavailable")
	}
	set = sel.numbers(set)
	var matches []selectedMessage
	latest := 0
	for i, known := range sel.Messages {
		for latest < len(data.Messages) && data.Messages[latest].UID < known.UID {
			latest++
		}
		if latest < len(data.Messages) && data.Messages[latest].UID == known.UID && matchesNumber(set, uint32(i+1), known.UID) {
			if len(matches) == limit {
				return nil, workLimit
			}
			matches = append(matches, selectedMessage{seq: uint32(i + 1), message: data.Messages[latest]})
		}
	}
	return matches, nil
}

func matchingUIDs(matches []selectedMessage) []imap.UID {
	uids := make([]imap.UID, len(matches))
	for i, msg := range matches {
		uids[i] = msg.UID
	}
	return uids
}

func (s *session) changeFlags(ctx context.Context, uids []imap.UID, mode string, flags []imap.Flag) (map[imap.UID][]imap.Flag, error) {
	var result struct {
		Messages []struct {
			UID   imap.UID
			Flags []imap.Flag
		}
	}
	if err := s.call(ctx, request{Operation: "store", Folder: s.selected.folder, UIDs: uids, Mode: mode, Flags: &flags}, &result); err != nil {
		return nil, err
	}
	if result.Messages == nil || len(result.Messages) > len(uids) {
		return nil, unavailable
	}
	updated := make(map[imap.UID][]imap.Flag, len(result.Messages))
	for _, msg := range result.Messages {
		if _, duplicate := updated[msg.UID]; duplicate || !slices.Contains(uids, msg.UID) || !validFlags(msg.Flags) {
			return nil, unavailable
		}
		updated[msg.UID] = msg.Flags
	}
	return updated, nil
}

func (s *session) Store(w *imapserver.FetchWriter, set imap.NumSet, flags *imap.StoreFlags, _ *imap.StoreOptions) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.current(s.ctx)
	if err != nil {
		return err
	}
	if s.selected.readOnly || data.ReadOnly {
		return readOnly
	}
	matches, err := s.selected.matching(data, set, maxMutationUIDs)
	if err != nil || len(matches) == 0 {
		return err
	}
	var mode string
	switch flags.Op {
	case imap.StoreFlagsSet:
		mode = "set"
	case imap.StoreFlagsAdd:
		mode = "add"
	case imap.StoreFlagsDel:
		mode = "remove"
	default:
		return bad("Unsupported flag operation")
	}
	requested := canonicalFlags(flags.Flags)
	updated, err := s.changeFlags(s.ctx, matchingUIDs(matches), mode, requested)
	if err != nil {
		return err
	}
	_, uidCommand := set.(imap.UIDSet)
	for _, msg := range matches {
		newFlags, found := updated[msg.UID]
		if !found {
			continue
		}
		known := &s.selected.Messages[msg.seq-1]
		if !flags.Silent || !sameFlags(newFlags, expectedStoreFlags(known.Flags, requested, flags.Op)) {
			response := w.CreateMessage(msg.seq)
			if uidCommand {
				response.WriteUID(msg.UID)
			}
			response.WriteFlags(newFlags)
			if err := response.Close(); err != nil {
				return err
			}
		}
		known.Flags = newFlags
	}
	return nil
}

func expectedStoreFlags(known, requested []imap.Flag, op imap.StoreFlagsOp) []imap.Flag {
	expected := make([]imap.Flag, 0, len(known)+len(requested))
	for _, flag := range known {
		if flag == imap.FlagDraft || op == imap.StoreFlagsAdd || (op == imap.StoreFlagsDel && !hasFlag(requested, flag)) {
			expected = append(expected, flag)
		}
	}
	if op != imap.StoreFlagsDel {
		for _, flag := range requested {
			if !hasFlag(expected, flag) {
				expected = append(expected, flag)
			}
		}
	}
	return expected
}

func (s *session) Copy(set imap.NumSet, dest string) (*imap.CopyData, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.transfer("copy", set, dest)
}

func (s *session) Move(w *imapserver.MoveWriter, set imap.NumSet, dest string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.transfer("move", set, dest)
	if err != nil || data == nil {
		return err
	}
	if err := w.WriteCopyData(data); err != nil {
		return err
	}
	var source []imap.UID
	for i, uid := range data.SourceUIDs {
		if canonicalFolder(dest) != s.selected.folder || uid.Start != data.DestUIDs[i].Start {
			source = append(source, uid.Start)
		}
	}
	return s.selected.remove(source, w.WriteExpunge)
}

func (s *session) transfer(operation string, set imap.NumSet, dest string) (*imap.CopyData, error) {
	dest = canonicalFolder(dest)
	data, err := s.current(s.ctx)
	if err != nil {
		return nil, err
	}
	if (operation == "move" || dest == s.selected.folder) && (s.selected.readOnly || data.ReadOnly) {
		return nil, readOnly
	}
	matches, err := s.selected.matching(data, set, maxMutationUIDs)
	if err != nil || len(matches) == 0 {
		return nil, err
	}
	uids := matchingUIDs(matches)
	var result struct {
		UIDValidity                 uint32
		SourceUIDs, DestinationUIDs []imap.UID
	}
	input := request{Operation: operation, Folder: s.selected.folder, Destination: dest, UIDs: uids}
	if err := s.call(s.ctx, input, &result); err != nil {
		return nil, err
	}
	if result.UIDValidity == 0 || len(result.SourceUIDs) > len(uids) || len(result.DestinationUIDs) != len(result.SourceUIDs) {
		return nil, unavailable
	}
	if len(result.SourceUIDs) == 0 {
		return nil, nil
	}
	copyData := &imap.CopyData{UIDValidity: result.UIDValidity}
	seenSrc, seenDst := make(map[imap.UID]bool), make(map[imap.UID]bool)
	for i, src := range result.SourceUIDs {
		dst := result.DestinationUIDs[i]
		if !slices.Contains(uids, src) || seenSrc[src] || dst == 0 || seenDst[dst] {
			return nil, unavailable
		}
		seenSrc[src], seenDst[dst] = true, true
		// COPYUID maps corresponding positions, even if the destination set is out of order.
		copyData.SourceUIDs = append(copyData.SourceUIDs, imap.UIDRange{Start: src, Stop: src})
		copyData.DestUIDs = append(copyData.DestUIDs, imap.UIDRange{Start: dst, Stop: dst})
	}
	return copyData, nil
}

func (s *session) Expunge(w *imapserver.ExpungeWriter, set *imap.UIDSet) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := s.current(s.ctx)
	if err != nil {
		return err
	}
	if s.selected.readOnly || data.ReadOnly {
		return readOnly
	}
	if s.selected.folder == "Trash" {
		return nil
	}
	var uids []imap.UID
	if set == nil {
		for _, msg := range data.Messages {
			if hasFlag(msg.Flags, imap.FlagDeleted) {
				uids = append(uids, msg.UID)
			}
		}
	} else {
		matches, err := s.selected.matching(data, *set, maxFolderSize)
		if err != nil {
			return err
		}
		for _, msg := range matches {
			if hasFlag(msg.Flags, imap.FlagDeleted) {
				uids = append(uids, msg.UID)
			}
		}
	}
	batchSize := 500
	if s.selected.folder == "Drafts" {
		batchSize = 32
	}
	// go-imap passes a zero writer for CLOSE and unselects only on success.
	closing := *w == (imapserver.ExpungeWriter{})
	for batch := range slices.Chunk(uids, batchSize) {
		var result struct {
			UIDs          []imap.UID
			FailureStatus int
		}
		input := request{Operation: "expunge", Folder: s.selected.folder, UIDs: batch}
		if err := s.call(s.ctx, input, &result); err != nil {
			return err
		}
		for _, uid := range result.UIDs {
			if !slices.Contains(batch, uid) {
				return unavailable
			}
		}
		if closing {
			if len(result.UIDs) > 0 {
				s.selected.Revision = ""
			}
		} else if err := s.selected.remove(result.UIDs, w.WriteExpunge); err != nil {
			return err
		}
		if result.FailureStatus != 0 {
			return s.commandError(backendError("expunge", result.FailureStatus))
		}
	}
	return nil
}

func (sel *selection) remove(uids []imap.UID, write func(uint32) error) error {
	if len(uids) == 0 {
		return nil
	}
	removed := make(map[imap.UID]bool, len(uids))
	for _, uid := range uids {
		removed[uid] = true
	}
	for i, msg := range slices.Backward(sel.Messages) {
		if removed[msg.UID] {
			if err := write(uint32(i + 1)); err != nil {
				return err
			}
		}
	}
	sel.Messages = slices.DeleteFunc(sel.Messages, func(msg message) bool { return removed[msg.UID] })
	return nil
}
