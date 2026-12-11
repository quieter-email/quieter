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

func (s *session) changeFlags(ctx context.Context, uids []imap.UID, mode string, flags []imap.Flag) (snapshot, error) {
	var data snapshot
	if err := s.call(ctx, request{Operation: "store", Folder: s.selected.folder, UIDs: uids, Mode: mode, Flags: &flags}, &data); err != nil {
		return snapshot{}, err
	}
	if err := data.validate(); err != nil {
		return snapshot{}, err
	}
	return data, s.checkUIDValidity(data)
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
	updated, err := s.changeFlags(s.ctx, matchingUIDs(matches), mode, canonicalFlags(flags.Flags))
	if err != nil {
		return err
	}
	_, uidCommand := set.(imap.UIDSet)
	for _, msg := range matches {
		if index := updated.messageIndex(msg.UID); index >= 0 {
			newFlags := updated.Messages[index].Flags
			if !flags.Silent {
				response := w.CreateMessage(msg.seq)
				if uidCommand {
					response.WriteUID(msg.UID)
				}
				response.WriteFlags(newFlags)
				if err := response.Close(); err != nil {
					return err
				}
			}
			s.selected.Messages[msg.seq-1].Flags = newFlags
		}
	}
	return nil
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
	input := request{Operation: "expunge", Folder: s.selected.folder}
	if set != nil {
		matches, err := s.selected.matching(data, *set, maxMutationUIDs)
		if err != nil || len(matches) == 0 {
			return err
		}
		input.UIDs = matchingUIDs(matches)
	}
	var result struct{ UIDs []imap.UID }
	if err := s.call(s.ctx, input, &result); err != nil {
		return err
	}
	return s.selected.remove(result.UIDs, w.WriteExpunge)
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
