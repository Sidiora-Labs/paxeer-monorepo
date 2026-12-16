package decode

import (
	"context"
	"math/big"
	"testing"

	perpsabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps/abi"
	"github.com/stretchr/testify/require"
)

func TestQuoteLeaseReplay(t *testing.T) {
	r, _ := newTestRegistry(t)
	log := func(name string, index uint, args ...any) Log {
		l := packLog(t, "OrderExpired", index, big.NewInt(1), alice, big.NewInt(0))
		var err error
		l.Topics, l.Data, err = perpsabi.PackEvent(name, args...)
		require.NoError(t, err)
		return l
	}
	header := endBlock(log("QuoteExpiryPass", 5, uint64(100), uint32(2)))
	removed := endBlock(log("OrderExpired", 6, big.NewInt(1), alice, big.NewInt(0)))
	retired := endBlock(log("QuoteLeaseEnded", 7, alice, uint64(1), uint8(1), uint16(1)))
	opened := log("QuoteLeaseSet", 0, alice, uint64(2), uint64(110), uint64(10000))
	placed := log("OrderPlaced", 1, big.NewInt(2), alice, big.NewInt(0), uint8(0), true, big.NewInt(59000), big.NewInt(100))
	tagged := log("QuoteTagged", 2, big.NewInt(2), alice, uint64(2))
	cancelled := log("OrderCancelled", 3, big.NewInt(2), alice)
	pulled := log("OrdersPulled", 4, alice, big.NewInt(2), [32]byte{}, big.NewInt(2), uint16(1), false)
	events := []Log{opened, placed, tagged, cancelled, pulled, pulled, header, removed, retired, removed}
	for replay := 0; replay < 2; replay++ {
		result, err := r.Decode(context.Background(), nil, events)
		require.NoError(t, err)
		require.Empty(t, result.Raw)
		require.Len(t, result.Decoded, 8)
		for i, name := range []string{"QuoteExpiryPass", "OrderExpired", "QuoteLeaseEnded", "QuoteLeaseSet", "OrderPlaced", "QuoteTagged", "OrderCancelled", "OrdersPulled"} {
			require.Equal(t, name, result.Decoded[i].Event.EventName)
			require.Equal(t, []uint{5, 6, 7, 0, 1, 2, 3, 4}[i], result.Decoded[i].Event.LogIndex)
		}
	}
	_, err := r.Decode(context.Background(), nil, events[:8])
	require.ErrorIs(t, err, ErrInvalidLog)
}

var quoteProtocolRows = []tableRow{
	{name: "OrdersPulled", sources: "0x1015", inputs: []string{"address indexed user", "uint256 indexed cutoff", "bytes32 filterHash", "uint256 lastScanned", "uint16 removed", "bool more"}},
	{name: "QuoteLeaseSet", sources: "0x1015", inputs: []string{"address indexed user", "uint64 indexed epoch", "uint64 endHeight", "uint64 endUnix"}},
	{name: "QuoteTagged", sources: "0x1015", inputs: []string{"uint256 indexed orderId", "address indexed user", "uint64 indexed epoch"}},
	{name: "QuoteLeaseEnded", sources: "0x1015", inputs: []string{"address indexed user", "uint64 indexed epoch", "uint8 reason", "uint16 removed"}},
	{name: "QuoteExpiryPass", sources: "0x1015", inputs: []string{"uint64 indexed height", "uint32 followingLogs"}},
}
