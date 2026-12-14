package wal

import (
	"context"
	"slices"

	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/proto"
)

// NewHistoryWAL uses the changelog wire format with MVCC's nil-as-delete
// convention. Commitment and receipt changelog readers have their own semantics.
func NewHistoryWAL(dir string, config Config) (ChangelogWAL, error) {
	return NewWAL(context.Background(), marshalHistory, unmarshalHistory, dir, config)
}

func marshalHistory(entry proto.ChangelogEntry) ([]byte, error) {
	// SDK deletes already carry Delete. Direct MVCC callers can also pass a
	// nil value alone. Make those deletes explicit without changing shared
	// pairs in the async queue or the commitment store.
	copied := false
	for i, cs := range entry.Changesets {
		var updated *proto.NamedChangeSet
		for j, pair := range cs.Changeset.Pairs {
			if pair.Delete || pair.Value != nil {
				continue
			}
			if !copied {
				entry.Changesets = slices.Clone(entry.Changesets)
				copied = true
			}
			if updated == nil {
				clone := *cs
				clone.Changeset.Pairs = slices.Clone(cs.Changeset.Pairs)
				updated = &clone
				entry.Changesets[i] = updated
			}
			updated.Changeset.Pairs[j] = &proto.KVPair{Key: pair.Key, Delete: true}
		}
	}
	return entry.Marshal()
}

func unmarshalHistory(data []byte) (proto.ChangelogEntry, error) {
	var entry proto.ChangelogEntry
	if err := entry.Unmarshal(data); err != nil {
		return entry, err
	}
	// Proto3 omits zero-length bytes. The SDK has always encoded the
	// operation separately, so even legacy empty sets are recoverable.
	for _, cs := range entry.Changesets {
		for _, pair := range cs.Changeset.Pairs {
			if pair.Delete {
				pair.Value = nil
			} else if pair.Value == nil {
				pair.Value = []byte{}
			}
		}
	}
	return entry, nil
}
