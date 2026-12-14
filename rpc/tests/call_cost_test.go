package tests

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	evmrpc "github.com/Sidiora-Labs/Paxeer-X-Network/rpc"
	rpcconfig "github.com/Sidiora-Labs/Paxeer-X-Network/rpc/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client"
	"github.com/stretchr/testify/require"
)

func BenchmarkCommittedCall(b *testing.B) {
	a := app.Setup(b, false, true, false)
	defer a.Close()
	a.ChainID = "pax-test"
	c := &MockClient{}
	finalizeFixtureBlock(a, c, nil)
	h := a.LastBlockHeight()
	require.Eventually(b, func() bool { return a.GetStateStore().GetLatestVersion() >= h }, 10*time.Second, time.Millisecond)
	cfg := rpcconfig.DefaultConfig
	cfg.HTTPPort, cfg.WSPort, cfg.IPRateLimitRPS = 0, 0, 0
	srv, err := evmrpc.NewEVMHTTPServer(cfg, c, &a.EvmKeeper, a.BeginBlockKeepers, a.BaseApp, a.TracerAnteHandler, a.RPCContextProvider, func(int64) client.TxConfig { return a.GetTxConfig() }, b.TempDir(), a.GetStateStore(), a.SnapshotAwareRPCContextProvider())
	require.NoError(b, err)
	defer srv.Stop()
	hash := bytes.Clone(a.LastCommitID().Hash)
	for _, tag := range []string{"latest", fmt.Sprintf("0x%x", h)} {
		b.Run(tag, func(b *testing.B) {
			body := []byte(fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"0x1234567890123456789012345678901234567890"},"%s"]}`, tag))
			for b.Loop() {
				r := httptest.NewRequest(http.MethodPost, "http://localhost/", bytes.NewReader(body))
				r.Header.Set("Content-Type", "application/json")
				rec := httptest.NewRecorder()
				srv.(http.Handler).ServeHTTP(rec, r)
				if rec.Code != 200 || !bytes.Contains(rec.Body.Bytes(), []byte(`"result":"0x"`)) {
					b.Fatal(rec.Code, rec.Body.String())
				}
			}
		})
	}
	require.Equal(b, hash, a.LastCommitID().Hash)
}
