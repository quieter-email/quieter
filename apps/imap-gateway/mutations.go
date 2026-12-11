package main

import (
	"context"
	"iter"
	"slices"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
)

type selectedMessage struct {
	seq uint32
	message
}

// A nil set is plain EXPUNGE or CLOSE. Include new arrivals in that case,
// with sequence zero because the client has not received their EXISTS yet.
func (sel *selection) matching(data snapshot, set imap.NumSet) (iter.Seq2[selectedMessage, error], error) {
	if set != nil {
		if imap.IsSearchRes(set) {
			return nil, bad("SEARCHRES is unavailable")
		}
		set = sel.numbers(set)
	}
	return func(yield func(selectedMessage, error) bool) {
		known := 0
		for i := range data.index.count {
			record, err := data.index.at(i, false)
			if err != nil {
				yield(selectedMessage{}, err)
				return
			}
			row := *record
			var seq uint32
			for known < sel.index.count {
				prior, err := sel.index.at(known, false)
				if err != nil {
					yield(selectedMessage{}, err)
					return
				}
				if prior.UID > row.UID {
					break
				}
				known++
				if prior.UID == row.UID {
					seq = uint32(known)
					break
				}
			}
			if set != nil && (seq == 0 || !matchesNumber(set, seq, row.UID)) {
				continue
			}
			if !yield(selectedMessage{seq: seq, message: row.message()}, nil) {
				return
			}
		}
	}, nil
}

func (sel *selection) mutationTargets(data snapshot, set imap.NumSet) ([]selectedMessage, error) {
	stream, err := sel.matching(data, set)
	if err != nil {
		return nil, err
	}
	var matches []selectedMessage
	for msg, err := range stream {
		if err != nil {
			return nil, err
		}
		if len(matches) == maxMutationUIDs {
			return nil, workLimit
		}
		matches = append(matches, msg)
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
	defer s.discardPending()
	data, err := s.current(s.ctx)
	if err != nil {
		return err
	}
	if s.selected.readOnly || data.ReadOnly {
		return readOnly
	}
	matches, err := s.selected.mutationTargets(data, set)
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
		known, err := s.selected.index.at(int(msg.seq)-1, true)
		if err != nil {
			return err
		}
		if !flags.Silent || !sameFlags(newFlags, expectedStoreFlags(projectedFlagSets[byte(known.DateFlags)], requested, flags.Op)) {
			response := w.CreateMessage(msg.seq)
			if uidCommand {
				response.WriteUID(msg.UID)
			}
			response.WriteFlags(newFlags)
			if err := response.Close(); err != nil {
				return err
			}
		}
		if err := known.setFlags(newFlags); err != nil {
			return err
		}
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
	defer s.discardPending()
	return s.transfer("copy", set, dest)
}

func (s *session) Move(w *imapserver.MoveWriter, set imap.NumSet, dest string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.discardPending()
	data, err := s.transfer("move", set, dest)
	if err != nil || data == nil {
		return err
	}
	if err := w.WriteCopyData(data); err != nil {
		return err
	}
	removed := make(map[imap.UID]bool, len(data.SourceUIDs))
	for _, uid := range data.SourceUIDs {
		removed[uid.Start] = true
	}
	idx := s.selected.index
	for i := idx.count - 1; i >= 0; i-- {
		row, err := idx.at(i, false)
		if err != nil {
			_ = s.peer.Close()
			return err
		}
		if removed[row.UID] {
			if err := w.WriteExpunge(uint32(i + 1)); err != nil {
				_ = s.peer.Close()
				return err
			}
			row, err = idx.at(i, true)
			if err != nil {
				_ = s.peer.Close()
				return err
			}
			row.UID = 0
		}
	}
	if err := idx.compact(); err != nil {
		_ = s.peer.Close()
		return err
	}
	return nil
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
	matches, err := s.selected.mutationTargets(data, set)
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

func (s *session) Expunge(w *imapserver.ExpungeWriter, set *imap.UIDSet) (resultErr error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.discardPending()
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
	var targets imap.NumSet
	if set != nil {
		targets = *set
	}
	matches, err := s.selected.matching(data, targets)
	if err != nil {
		return err
	}
	batchSize := 500
	if s.selected.folder == "Drafts" {
		batchSize = 32
	}
	// go-imap passes a zero writer for CLOSE and unselects only on success.
	closing := *w == (imapserver.ExpungeWriter{})
	removed := uint32(0)
	defer func() {
		if removed > 0 {
			if err := s.selected.index.compact(); err != nil {
				_ = s.peer.Close()
				resultErr = err
			}
		}
	}()
	batch := make([]imap.UID, 0, batchSize)
	sequences := make(map[imap.UID]uint32, batchSize)
	flush := func() error {
		var result struct {
			UIDs          []imap.UID
			FailureStatus int
		}
		input := request{Operation: "expunge", Folder: s.selected.folder, UIDs: batch}
		if err := s.call(s.ctx, input, &result); err != nil {
			return err
		}
		slices.Sort(result.UIDs)
		for _, uid := range result.UIDs {
			seq, ok := sequences[uid]
			if !ok {
				return unavailable
			}
			delete(sequences, uid)
			if closing || seq == 0 {
				s.selected.Revision = ""
			} else {
				if err := w.WriteExpunge(seq - removed); err != nil {
					_ = s.peer.Close()
					return err
				}
				row, err := s.selected.index.at(int(seq)-1, true)
				if err != nil {
					_ = s.peer.Close()
					return err
				}
				row.UID = 0
				removed++
			}
		}
		if result.FailureStatus != 0 {
			return s.commandError(backendError("expunge", result.FailureStatus))
		}
		batch = batch[:0]
		clear(sequences)
		return nil
	}
	for msg, err := range matches {
		if err != nil {
			return err
		}
		if hasFlag(msg.Flags, imap.FlagDeleted) {
			batch = append(batch, msg.UID)
			sequences[msg.UID] = msg.seq
			if len(batch) == batchSize {
				if err := flush(); err != nil {
					return err
				}
			}
		}
	}
	if len(batch) > 0 {
		return flush()
	}
	return nil
}
