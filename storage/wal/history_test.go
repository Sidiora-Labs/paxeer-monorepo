package wal

import (
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/proto"
	"github.com/stretchr/testify/require"
)

func TestHistoryWALRoundTrip(t *testing.T) {
	dir := t.TempDir()
	log, err := NewHistoryWAL(dir, Config{})
	require.NoError(t, err)
	pairs := []*proto.KVPair{
		{Key: []byte("empty"), Value: []byte{}},
		{Key: []byte("full"), Value: []byte("value")},
		{Key: []byte("deleted"), Delete: true},
		{Key: []byte("implicit")},
	}
	entry := proto.ChangelogEntry{Version: 7, Changesets: []*proto.NamedChangeSet{
		{Name: "bank", Changeset: proto.ChangeSet{Pairs: pairs}},
	}}
	require.NoError(t, log.Write(entry))
	require.NoError(t, log.Close())
	require.False(t, pairs[3].Delete)

	log, err = NewHistoryWAL(dir, Config{})
	require.NoError(t, err)
	defer func() { require.NoError(t, log.Close()) }()
	got, err := log.ReadAt(1)
	require.NoError(t, err)
	require.Equal(t, int64(7), got.Version)
	values := got.Changesets[0].Changeset.Pairs
	require.Equal(t, pairs[:3], values[:3])
	require.Equal(t, &proto.KVPair{Key: []byte("implicit"), Delete: true}, values[3])
}
