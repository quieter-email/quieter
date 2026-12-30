package main

import (
	"encoding/binary"
	"math"
	"os"
	"slices"
	"time"

	"github.com/emersion/go-imap/v2"
)

// Each session can have a selected view and one replacement during refresh.
// At 128 connections the in-memory prefixes use at most 128 MiB combined.
const memoryPages = 16
const pageBytes = snapshotPageSize * 16

// Only numeric sequence metadata can reach the spill file. UTC milliseconds
// leave a low byte for the flags. The database uses signed 32-bit raw sizes.
type indexRecord struct {
	UID       imap.UID
	Size      int32
	DateFlags int64
}

type indexPage [snapshotPageSize]indexRecord

type messageIndex struct {
	pages   []*indexPage
	count   int
	lastUID imap.UID
	spill   *os.File
	// Compaction can read one page while writing an earlier one.
	cache [2]*cachedPage
}

type cachedPage struct {
	number int
	dirty  bool
	rows   indexPage
}

func (idx *messageIndex) close() {
	if idx.spill != nil {
		idx.spill.Close()
		idx.spill = nil
	}
}

func (idx *messageIndex) writePage(number int, page *indexPage) error {
	var buf [pageBytes]byte
	if _, err := binary.Encode(buf[:], binary.LittleEndian, page); err != nil {
		reportFailure("index", "encode", 0)
		return unavailable
	}
	if _, err := idx.spill.WriteAt(buf[:], int64(number)*pageBytes); err != nil {
		reportFailure("index", "write", 0)
		return unavailable
	}
	return nil
}

// A returned record is valid until the next index access.
func (idx *messageIndex) at(i int, write bool) (*indexRecord, error) {
	page, offset := i/snapshotPageSize, i%snapshotPageSize
	if page < len(idx.pages) {
		return &idx.pages[page][offset], nil
	}
	number := page - memoryPages
	if idx.cache[0] == nil || idx.cache[0].number != number {
		slot := idx.cache[1]
		if slot == nil || slot.number != number {
			if slot == nil {
				slot = new(cachedPage)
			} else if slot.dirty {
				if err := idx.writePage(slot.number, &slot.rows); err != nil {
					return nil, err
				}
				slot.dirty = false
			}
			var buf [pageBytes]byte
			if _, err := idx.spill.ReadAt(buf[:], int64(number)*pageBytes); err != nil {
				reportFailure("index", "read", 0)
				return nil, unavailable
			}
			if _, err := binary.Decode(buf[:], binary.LittleEndian, &slot.rows); err != nil {
				reportFailure("index", "decode", 0)
				return nil, unavailable
			}
			slot.number = number
		}
		idx.cache[0], idx.cache[1] = slot, idx.cache[0]
	}
	if write {
		idx.cache[0].dirty = true
	}
	return &idx.cache[0].rows[offset], nil
}

func (r indexRecord) message() message {
	msg := message{UID: r.UID, InternalDate: time.UnixMilli(r.DateFlags >> 8).UTC(), Flags: projectedFlagSets[byte(r.DateFlags)]}
	if r.Size >= 0 {
		size := int64(r.Size)
		msg.Size = &size
	}
	return msg
}

func (r *indexRecord) setFlags(flags []imap.Flag) error {
	var mask int64
	for _, flag := range flags {
		i := slices.Index(projectedFlags[:], flag)
		if i < 0 || mask&(1<<i) != 0 {
			return unavailable
		}
		mask |= 1 << i
	}
	r.DateFlags = r.DateFlags&^255 | mask
	return nil
}

func (idx *messageIndex) appendPage(messages []message) error {
	if len(messages) == 0 {
		return nil
	}
	page := new(indexPage)
	for i, msg := range messages {
		row := indexRecord{UID: msg.UID, Size: -1, DateFlags: msg.InternalDate.UnixMilli() << 8}
		if msg.Size != nil {
			if *msg.Size < 0 || *msg.Size > math.MaxInt32 {
				return unavailable
			}
			row.Size = int32(*msg.Size)
		}
		if err := row.setFlags(msg.Flags); err != nil {
			return err
		}
		page[i] = row
	}
	if len(idx.pages) < memoryPages {
		idx.pages = append(idx.pages, page)
	} else {
		if idx.spill == nil {
			file, err := os.CreateTemp("", "quieter-imap-*")
			if err != nil {
				reportFailure("index", "create-temp-file", 0)
				return unavailable
			}
			// Unlink immediately so the file is private and disappears even on crash.
			if err := os.Remove(file.Name()); err != nil {
				reportFailure("index", "unlink-temp-file", 0)
				file.Close()
				return unavailable
			}
			idx.spill = file
		}
		if err := idx.writePage(idx.count/snapshotPageSize-memoryPages, page); err != nil {
			return err
		}
	}
	idx.count += len(messages)
	idx.lastUID = messages[len(messages)-1].UID
	return nil
}

// Defer renumbering until all batches finish, including on partial failures.
func (idx *messageIndex) compact() error {
	kept := 0
	idx.lastUID = 0
	for i := range idx.count {
		row, err := idx.at(i, false)
		if err != nil {
			return err
		}
		if row.UID == 0 {
			continue
		}
		record := *row
		if kept != i {
			dst, err := idx.at(kept, true)
			if err != nil {
				return err
			}
			*dst = record
		}
		idx.lastUID = record.UID
		kept++
	}
	idx.count = kept
	n := (kept + snapshotPageSize - 1) / snapshotPageSize
	if n <= memoryPages {
		idx.pages = slices.Delete(idx.pages, n, len(idx.pages))
		idx.close()
		idx.cache = [2]*cachedPage{}
	}
	return nil
}
