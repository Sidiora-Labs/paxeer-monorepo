package chainflowdatagateway_test

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	sdk "github.com/Sidiora-Labs/paxeer-monorepo/sdk/chainflow/go"
	"github.com/Sidiora-Labs/paxeer-monorepo/sdk/chainflow/go/option"
	"github.com/gorilla/websocket"
)

func TestOperationCredentials(t *testing.T) {
	marker := fmt.Sprintf("marker+%d", http.StatusOK)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		if websocket.IsWebSocketUpgrade(r) {
			if r.Header.Get("X-API-Key") != "" || r.URL.Query().Get("token") != marker {
				t.Error("wrong upgrade credentials")
			}
			upgrader := websocket.Upgrader{}
			conn, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				t.Error(err)
				return
			}
			defer conn.Close()
			if err := conn.WriteMessage(websocket.TextMessage, []byte(path)); err != nil {
				t.Error(err)
			}
			return
		}
		expected := "read"
		if path == "/health" {
			expected = ""
		} else if path == "/auth/ws-token" {
			expected = "mint"
		}
		if r.Header.Get("X-API-Key") != expected || r.URL.Query().Has("token") {
			t.Errorf("wrong credentials for %s", path)
		}
		if path == "/health" {
			fmt.Fprint(w, "ok")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, "{}")
	}))
	defer server.Close()
	client := sdk.NewClient(option.WithBaseURL(server.URL), option.WithRestAPIKey("read"), option.WithWsMintKey("mint"), option.WithWsToken(marker))
	ctx := context.Background()
	if _, err := client.Gateway.ListHealth(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := client.PriceFeeds.List(ctx, sdk.MarketBtc); err != nil {
		t.Fatal(err)
	}
	if _, err := client.Gateway.CreateWebSocketToken(ctx, sdk.GatewayCreateWebSocketTokenParams{Symbol: sdk.F(sdk.WsScopeBtc)}); err != nil {
		t.Fatal(err)
	}
	ws := client.WebSockets
	for path, connect := range map[string]func(context.Context, ...option.RequestOption) (*websocket.Conn, error){
		"/ws/markets": ws.ConnectMarkets, "/ws/explorer": ws.ConnectExplorer, "/explorer": ws.ConnectExplorerAlias,
		"/ws/btc": func(ctx context.Context, opts ...option.RequestOption) (*websocket.Conn, error) {
			return ws.ConnectPriceFeed(ctx, sdk.MarketBtc, opts...)
		},
	} {
		t.Run(path, func(t *testing.T) {
			conn, err := connect(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			_, data, err := conn.ReadMessage()
			if err != nil || string(data) != path {
				t.Fatalf("expected %s, received %s (%v)", path, data, err)
			}
		})
	}
}
