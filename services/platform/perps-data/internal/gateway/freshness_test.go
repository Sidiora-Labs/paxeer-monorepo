package gateway

import (
	"bytes"
	"context"
	"encoding/binary"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/nats-io/nats.go"

	priceabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed/abi"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/decode"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/rest"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/telemetry"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/testdb"
)

type priceNode struct {
	rest.SpotNode
	calls chan ethereum.CallMsg
	ready chan struct{}
}

func (n *priceNode) CallContract(ctx context.Context, msg ethereum.CallMsg, block *big.Int) ([]byte, error) {
	n.calls <- msg
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-n.ready:
	}
	// ABI words for a single static Params tuple or a dynamic Price array.
	if len(msg.Data) == 4 {
		data := make([]byte, 10*32)
		binary.BigEndian.PutUint64(data[len(data)-8:], 20000)
		return data, nil
	}
	words := make([]byte, (2+18*6)*32)
	set := func(i int, v uint64) { binary.BigEndian.PutUint64(words[32*i+24:], v) }
	set(0, 32)
	set(1, 18)
	for i := range 18 {
		start := 2 + i*6
		set(start, 100)
		set(start+1, 101)
		set(start+2, 1700000000123)
		set(start+3, 10)
		set(start+4, 1)
		if i > 0 {
			set(start+5, 1)
		}
	}
	return words, nil
}

func TestGatewayPriceFeed(t *testing.T) {
	metrics, err := telemetry.New(config.Gateway)
	if err != nil {
		t.Fatal(err)
	}
	node := &priceNode{calls: make(chan ethereum.CallMsg, 8), ready: make(chan struct{})}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	srv, err := NewServer(ctx, Options{DB: testdb.Open(t), NATS: &nats.Conn{}, Chain: testChain, AuthSecret: testSecret, Node: node, Metrics: metrics})
	if err != nil {
		t.Fatal(err)
	}
	contract, err := abi.JSON(strings.NewReader(priceabi.JSON))
	if err != nil {
		t.Fatal(err)
	}
	go srv.runPrices(ctx)
	methods := map[string]bool{}
	for range 2 {
		select {
		case msg := <-node.calls:
			method, err := contract.MethodById(msg.Data)
			if err != nil || msg.To == nil || *msg.To != decode.PricefeedAddress {
				t.Fatalf("bad price feed request %v %v", msg, err)
			}
			methods[method.Name] = true
			if method.Name == "getPrices" {
				args, err := method.Inputs.Unpack(msg.Data[4:])
				if err != nil || len(args[0].([]*big.Int)) != 18 {
					t.Fatalf("batch: %v %v", args, err)
				}
			}
		case <-time.After(3 * time.Second):
			t.Fatal("no background poll")
		}
	}
	if !methods["getParams"] || !methods["getPrices"] {
		t.Fatalf("calls %v", methods)
	}
	get := func(path string) []byte {
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusOK {
			t.Fatal(rec.Code, rec.Body)
		}
		return rec.Body.Bytes()
	}
	if !bytes.Contains(get("/api/tickers"), []byte(`"price_time":null,"price_stale":null,"price_max_age_ms":null`)) {
		t.Fatal("expected unknown while node is unavailable")
	}
	close(node.ready)
	deadline := time.Now().Add(3 * time.Second)
	for srv.providers.Prices.Read() == nil {
		if time.Now().After(deadline) {
			t.Fatal("reading unavailable")
		}
		time.Sleep(time.Millisecond)
	}
	for _, tc := range []struct{ path, verdict string }{{"/api/ticker/BTC", "true"}, {"/api/markets/eth", "false"}} {
		body := get(tc.path)
		if !bytes.Contains(body, []byte(`"price_time":1700000000123,"price_stale":`+tc.verdict+`,"price_max_age_ms":20000`)) {
			t.Fatalf("%s: %s", tc.path, body)
		}
	}
	if len(node.calls) != 0 {
		t.Fatal("extra chain call")
	}
}
