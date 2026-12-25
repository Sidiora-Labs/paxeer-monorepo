package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/capabilities"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum/rpc"
)

type authorityTestRPC struct {
	calls     atomic.Int64
	height    uint64
	timestamp uint64
}

func (n *authorityTestRPC) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	n.calls.Add(1)
	var request struct {
		ID     uint64 `json:"id"`
		Method string `json:"method"`
	}
	_ = json.NewDecoder(r.Body).Decode(&request)
	result := any(nil)
	switch request.Method {
	case "eth_chainId":
		result = "0x7d"
	case "eth_getBlockByNumber":
		result = map[string]any{
			"number":    fmt.Sprintf("0x%x", n.height),
			"timestamp": fmt.Sprintf("0x%x", n.timestamp),
			"hash":      "0x" + fmt.Sprintf("%064x", n.height),
		}
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "result": result})
}

// startAuthorityTestServers starts one TLS server per node and trusts their
// certificate. The system roots are read once per process, so the test runs
// itself again in a process of its own, where nothing has read them before.
func startAuthorityTestServers(t *testing.T, nodes ...*authorityTestRPC) []string {
	t.Helper()
	endpoints := make([]string, 0, len(nodes))
	var roots bytes.Buffer
	for _, node := range nodes {
		server := httptest.NewTLSServer(node)
		t.Cleanup(server.Close)
		endpoints = append(endpoints, server.URL)
		if err := pem.Encode(&roots, &pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw}); err != nil {
			t.Fatal(err)
		}
	}
	path := filepath.Join(t.TempDir(), "roots.pem")
	if err := os.WriteFile(path, roots.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SSL_CERT_FILE", path)
	return endpoints
}

func inOwnProcess(t *testing.T) bool {
	t.Helper()
	const child = "AUTHORITY_NODECHOICE_TEST_CHILD"
	if os.Getenv(child) != "" {
		return true
	}
	command := exec.Command(os.Args[0], "-test.run=^"+t.Name()+"$", "-test.v")
	command.Env = append(os.Environ(), child+"=1")
	out, err := command.CombinedOutput()
	if err != nil || !bytes.Contains(out, []byte("--- PASS: "+t.Name())) {
		t.Fatalf("own process: %v\n%s", err, out)
	}
	return false
}

func authorityTestConfig(t *testing.T, endpoint, fallback string) *config.Config {
	t.Helper()
	client, err := rpc.DialOptions(context.Background(), endpoint)
	if err != nil {
		t.Fatal(err)
	}
	reader, err := capabilities.NewPinnedRPCReader(client)
	if err != nil {
		client.Close()
		t.Fatal(err)
	}
	manifest := deployment.Current()
	engine, err := capabilities.NewPreflightEngine(reader, manifest, developmentPoolRuntime, developmentSerialInterface, time.Minute, 10*time.Second)
	client.Close()
	if err != nil {
		t.Fatal(err)
	}
	document := networkAuthorityConfig{
		SchemaVersion: 2, Manifest: manifest, ReviewedPoolRuntime: developmentPoolRuntime,
		SerialInterfaceSHA256: developmentSerialInterface, ExpectedRevisionSHA256: engine.Revision().RevisionSHA256,
		SourceSchema: "indexer", GoAddresses: manifest.Addresses(), FrontendAddresses: manifest.Addresses(),
	}
	raw, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "network-authority.json")
	if err := os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	return &config.Config{
		NetworkAuthorityFile: path, NetworkAuthoritySHA256: fmt.Sprintf("%x", sha256.Sum256(raw)),
		NetworkRPCURL: endpoint, NetworkRPCURLFallback: fallback,
	}
}

func waitForAuthorityChoice(t *testing.T, authority *networkAuthority, want string) {
	t.Helper()
	deadline := time.Now().Add(6 * time.Second)
	for time.Now().Before(deadline) {
		if authority.choice.Chosen() == want {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("choice=%s, want %s", authority.choice.Chosen(), want)
}

func TestAuthorityFollowsTheSecondNode(t *testing.T) {
	if !inOwnProcess(t) {
		return
	}
	firstNode := &authorityTestRPC{height: 101, timestamp: 1000}
	secondNode := &authorityTestRPC{height: 102, timestamp: 1011}
	endpoints := startAuthorityTestServers(t, firstNode, secondNode)

	authority, err := newNetworkAuthority(context.Background(), nil, authorityTestConfig(t, endpoints[0], endpoints[1]), slog.Default())
	if err != nil {
		t.Fatal(err)
	}
	defer authority.Close()
	waitForAuthorityChoice(t, authority, "second")
	authority.choiceCancel()
	firstBefore, secondBefore := firstNode.calls.Load(), secondNode.calls.Load()
	var chainID string
	if err := authority.rpc.CallContext(context.Background(), &chainID, "eth_chainId"); err != nil {
		t.Fatal(err)
	}
	if chainID != "0x7d" || firstNode.calls.Load() != firstBefore || secondNode.calls.Load() <= secondBefore {
		t.Fatalf("chain=%s requests first=%d/%d second=%d/%d", chainID, firstBefore, firstNode.calls.Load(), secondBefore, secondNode.calls.Load())
	}
}

func TestAuthorityWithoutSecondNodeIsAsToday(t *testing.T) {
	if !inOwnProcess(t) {
		return
	}
	firstNode := &authorityTestRPC{height: 101, timestamp: 1000}
	endpoints := startAuthorityTestServers(t, firstNode)
	authority, err := newNetworkAuthority(context.Background(), nil, authorityTestConfig(t, endpoints[0], ""), slog.Default())
	if err != nil {
		t.Fatal(err)
	}
	defer authority.Close()
	if authority.choice.Chosen() != "first" {
		t.Fatalf("choice=%s, want first", authority.choice.Chosen())
	}
	authority.choiceCancel()
	before := firstNode.calls.Load()
	var chainID string
	if err := authority.rpc.CallContext(context.Background(), &chainID, "eth_chainId"); err != nil {
		t.Fatal(err)
	}
	if chainID != "0x7d" || firstNode.calls.Load() <= before {
		t.Fatalf("chain=%s first requests before=%d after=%d", chainID, before, firstNode.calls.Load())
	}
}
