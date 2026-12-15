package abi_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	perpsabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps/abi"
)

func TestABIEmbedLoads(t *testing.T) {
	parsed, err := perpsabi.ABI()
	require.NoError(t, err)
	require.Len(t, parsed.Methods, 67)
	require.Len(t, parsed.Events, 30)
	require.Len(t, parsed.Errors, 44)
	for _, name := range []string{"getBalance", "getBalance0", "getLockedBalance", "getLockedBalance0", "getAccountSummary", "getAccountSummary0", "getMarginMode", "getMarginMode0"} {
		require.Contains(t, parsed.Methods, name)
	}
	paused := parsed.Errors["PerpsPaused"].ID
	require.Equal(t, []byte{0xe0, 0x75, 0x36, 0x33}, paused[:4])
}

func TestV2SelectorsAndTopics(t *testing.T) {
	a, err := perpsabi.V2()
	require.NoError(t, err)
	require.Len(t, a.Methods, 75)
	require.Len(t, a.Errors, 47)
	require.Len(t, a.Events, 35)
	seen := map[string]string{}
	add := func(id []byte, sig string) {
		t.Helper()
		require.NotContains(t, seen, string(id), "%s collides with %s", sig, seen[string(id)])
		seen[string(id)] = sig
	}
	for _, m := range a.Methods {
		add(m.ID, m.Sig)
	}
	for _, e := range a.Errors {
		add(e.ID[:4], e.Sig)
	}
	for _, e := range a.Events {
		add(e.ID[:], e.Sig)
	}
}
