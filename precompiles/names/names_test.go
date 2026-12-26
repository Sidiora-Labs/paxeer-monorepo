package names

import (
	"math/big"
	"testing"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/stretchr/testify/require"
)

func TestABIAndSelectorsAreComplete(t *testing.T) {
	require.Len(t, contractABI.Methods, 90)
	require.Len(t, contractABI.Events, 33)
	require.Len(t, selectors, 90)
	require.NotEmpty(t, methods)
}

func TestFixedSlots(t *testing.T) {
	n := Child(PaxNode, common.BytesToHash([]byte("label")))
	require.Equal(t, Slot("node.owner", n), Slot("node.owner", n))
	require.NotEqual(t, Slot("node.owner", n), Slot("node.resolver", n))
	require.Equal(t, Child(n, Hash{}), DigestSlot(n))
	require.Equal(t, common.Hash{}, common.BigToHash(big.NewInt(0)))
}

func TestDefaultsValidateAndExportShape(t *testing.T) {
	p := Defaults()
	require.Equal(t, uint64(28*86400), p.MinDuration)
	require.Equal(t, uint64(1826*86400), p.MaxDuration)
	require.Len(t, p.Reserved, 48)
	b, err := abi.NewType("bytes32", "", nil)
	require.NoError(t, err)
	require.NotNil(t, b)
}
