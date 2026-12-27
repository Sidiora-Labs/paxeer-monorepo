package composite

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/proto"
)

func TestSplitBlockWatermarks(t *testing.T) {
	for _, separate := range []bool{false, true} {
		for _, async := range []bool{false, true} {
			t.Run(fmt.Sprintf("separate=%t/async=%t", separate, async), func(t *testing.T) {
				dir := t.TempDir()
				cfg := splitRecoveryConfig(dir, separate)
				cfg.AsyncWriteBuffer = 4
				s, err := NewCompositeStateStore(cfg, dir)
				require.NoError(t, err)
				t.Cleanup(func() { require.NoError(t, s.Close()) })
				apply := s.ApplyChangesetSync
				if async {
					apply = s.ApplyChangesetAsync
				}
				bankKey, evmKey := []byte("b"), []byte{0x15, 0x02}
				blocks := [][]*proto.NamedChangeSet{
					{{Name: "bank", Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{{Key: bankKey, Value: []byte("bank1")}}}}},
					{{Name: "evm", Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{{Key: evmKey, Value: []byte("evm2")}}}}},
					nil,
				}
				check := func(v int64) {
					t.Helper()
					require.Equal(t, v, s.cosmosStore.GetLatestVersion())
					require.Equal(t, v, s.evmStore.GetLatestVersion())
					require.Equal(t, v, s.GetLatestVersion())
					bank, err := s.Get("bank", v, bankKey)
					require.NoError(t, err)
					require.Equal(t, []byte("bank1"), bank)
					if v >= 2 {
						value, err := s.Get("evm", v, evmKey)
						require.NoError(t, err)
						require.Equal(t, []byte("evm2"), value)
						other, err := s.cosmosStore.Get("evm", v, evmKey)
						require.NoError(t, err)
						require.Nil(t, other)
					}
				}
				for i, block := range blocks {
					v := int64(i + 1)
					require.NoError(t, apply(v, block))
					if async {
						require.Eventually(t, func() bool { return s.GetLatestVersion() == v }, 10*time.Second, time.Millisecond, "block %d", v)
					}
					check(v)
				}
				require.NoError(t, s.Close())
				reopened, err := NewCompositeStateStore(cfg, dir)
				require.NoError(t, err)
				s = reopened
				check(3)
			})
		}
	}
}
