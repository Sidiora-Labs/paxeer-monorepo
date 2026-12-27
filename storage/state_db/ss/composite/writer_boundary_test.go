package composite

import (
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/db_engine/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/proto"
)

// Exit after the Cosmos batch completes, before the first EVM write.
// Neither database gets a graceful close in the child.
type stopBeforeEVM struct {
	types.StateStore
	cosmos types.StateStore
	prior  int64
}

func (s stopBeforeEVM) ApplyChangesetAsync(v int64, sets []*proto.NamedChangeSet) error {
	return s.ApplyChangesetSync(v, sets)
}

func (s stopBeforeEVM) ApplyChangesetSync(v int64, _ []*proto.NamedChangeSet) error {
	deadline := time.Now().Add(10 * time.Second)
	for s.cosmos.GetLatestVersion() != v {
		if time.Now().After(deadline) {
			return fmt.Errorf("Cosmos write did not finish")
		}
		time.Sleep(time.Millisecond)
	}
	if s.GetLatestVersion() != s.prior {
		return fmt.Errorf("EVM advanced before write")
	}
	os.Exit(77)
	return nil
}

func TestHistoryWriterBoundary(t *testing.T) {
	emptyKey, deletedKey := []byte{0x15, 0x03}, []byte{0x15, 0x04}
	evmKey := []byte{0x15, 0x02}
	sets := []*proto.NamedChangeSet{
		{Name: "bank", Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{{Key: []byte("b"), Value: []byte("bank2")}}}},
		{Name: "evm", Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{{Key: evmKey, Value: []byte("evm2")}, {Key: emptyKey, Value: []byte{}}, {Key: deletedKey}}}},
	}
	if dir := os.Getenv("HISTORY_CHILD_DIR"); dir != "" {
		separate, err := strconv.ParseBool(os.Getenv("HISTORY_SEPARATE"))
		require.NoError(t, err)
		s, err := NewCompositeStateStore(splitRecoveryConfig(dir, separate), dir)
		require.NoError(t, err)
		s.evmStore = stopBeforeEVM{s.evmStore, s.cosmosStore, s.evmStore.GetLatestVersion()}
		switch os.Getenv("HISTORY_BLOCK") {
		case "initial100":
			require.NoError(t, s.ApplyChangesetAsync(100, sets))
		case "first":
			require.NoError(t, s.ApplyChangesetAsync(1, sets))
		case "sync":
			require.NoError(t, s.ApplyChangesetSync(2, sets))
		case "async":
			require.NoError(t, s.ApplyChangesetAsync(2, sets))
		case "bank":
			require.NoError(t, s.ApplyChangesetAsync(2, sets[:1]))
		}
		t.Fatal("did not stop before EVM")
	}

	for _, separate := range []bool{false, true} {
		for _, block := range []string{"initial100", "first", "sync", "async", "bank"} {
			t.Run(fmt.Sprintf("separate=%t/%s", separate, block), func(t *testing.T) {
				dir := t.TempDir()
				cfg := splitRecoveryConfig(dir, separate)
				v := int64(1)
				if block == "initial100" {
					v = 100
				} else if block != "first" {
					v = 2
					s, err := NewCompositeStateStore(cfg, dir)
					require.NoError(t, err)
					require.NoError(t, s.ApplyChangesetSync(1, []*proto.NamedChangeSet{
						{Name: "evm", Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{{Key: deletedKey, Value: []byte("before")}}}},
					}))
					require.NoError(t, s.Close())
				}
				cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestHistoryWriterBoundary$")
				cmd.Env = append(os.Environ(), "HISTORY_CHILD_DIR="+dir, "HISTORY_SEPARATE="+strconv.FormatBool(separate), "HISTORY_BLOCK="+block)
				out, err := cmd.CombinedOutput()
				var exit *exec.ExitError
				require.ErrorAs(t, err, &exit, "%s", out)
				require.Equal(t, 77, exit.ExitCode(), "%s", out)

				for range 2 {
					s, err := NewCompositeStateStore(cfg, dir)
					require.NoError(t, err)
					require.Equal(t, v, s.cosmosStore.GetLatestVersion())
					require.Equal(t, v, s.evmStore.GetLatestVersion())
					require.Equal(t, v, s.GetLatestVersion())
					bank, err := s.Get("bank", v, []byte("b"))
					require.NoError(t, err)
					require.Equal(t, []byte("bank2"), bank)
					value, err := s.Get("evm", v, evmKey)
					require.NoError(t, err)
					prior, err := s.Get("evm", v, deletedKey)
					require.NoError(t, err)
					if block == "bank" {
						require.Equal(t, []byte("before"), prior)
						require.Nil(t, value)
					} else {
						require.Equal(t, []byte("evm2"), value)
						require.Nil(t, prior)
						empty, err := s.Get("evm", v, emptyKey)
						require.NoError(t, err)
						require.Equal(t, []byte{}, empty)
					}
					other, err := s.cosmosStore.Get("evm", v, evmKey)
					require.NoError(t, err)
					require.Nil(t, other)
					require.NoError(t, s.Close())
				}
			})
		}
	}
}

func TestRejectAmbiguousSplitHistory(t *testing.T) {
	dir := t.TempDir()
	cfg := splitRecoveryConfig(dir, false)
	s, err := NewCompositeStateStore(cfg, dir)
	require.NoError(t, err)
	require.NoError(t, s.SetLatestVersion(1))
	// The old split writer logged only Cosmos keys even on a mixed block.
	require.NoError(t, s.cosmosStore.ApplyChangesetAsync(2, []*proto.NamedChangeSet{
		{Name: "bank", Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{{Key: []byte("b"), Value: []byte("bank2")}}}},
	}))
	require.NoError(t, s.Close())
	for range 2 {
		reopened, err := NewCompositeStateStore(cfg, dir)
		require.ErrorContains(t, err, "unknown EVM changes at version 2")
		require.Nil(t, reopened)
	}
}

// A full block at 100 alone cannot prove that the first 99 blocks never existed.
func TestRejectMissingSplitPrefix(t *testing.T) {
	dir := t.TempDir()
	cfg := splitRecoveryConfig(dir, false)
	s, err := NewCompositeStateStore(cfg, dir)
	require.NoError(t, err)
	require.NoError(t, s.cosmosStore.ApplyChangesetSync(99, nil))
	require.NoError(t, s.cosmosStore.ApplyChangesetAsync(100, []*proto.NamedChangeSet{
		{Name: "evm", Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{{Key: []byte{0x15, 0x02}, Value: []byte("evm100")}}}},
	}))
	require.NoError(t, s.Close())
	for range 2 {
		reopened, err := NewCompositeStateStore(cfg, dir)
		require.ErrorContains(t, err, "expected version 1, got 100")
		require.Nil(t, reopened)
	}
}
