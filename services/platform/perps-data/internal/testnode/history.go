package testnode

import (
	"math/big"
	"testing"

	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/ethereum/go-ethereum/rpc"
)

// Earliest bounds log scans on local chains whose initial height is above one.
func Earliest(t *testing.T, client *ethclient.Client) uint64 {
	t.Helper()
	header, err := client.HeaderByNumber(t.Context(), big.NewInt(int64(rpc.EarliestBlockNumber)))
	if err != nil {
		t.Fatalf("earliest block: %v", err)
	}
	return max(1, header.Number.Uint64())
}
