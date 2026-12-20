package chainflowdatagateway

import (
	"context"
	"errors"
	"net/http"
	"slices"

	"github.com/Sidiora-Labs/paxeer-monorepo/sdk/chainflow/go/internal/requestconfig"
	"github.com/Sidiora-Labs/paxeer-monorepo/sdk/chainflow/go/option"
	"github.com/gorilla/websocket"
)

// WebSocketService opens scoped streams. Callers own the returned connections.
type WebSocketService struct {
	options []option.RequestOption
}

// ConnectPriceFeed opens a stream for one feed.
func (s *WebSocketService) ConnectPriceFeed(ctx context.Context, market Market, opts ...option.RequestOption) (*websocket.Conn, error) {
	if !market.IsKnown() {
		return nil, errors.New("unknown feed")
	}
	return s.connect(ctx, "ws/"+string(market), opts)
}

// ConnectMarkets opens the market summaries stream.
func (s *WebSocketService) ConnectMarkets(ctx context.Context, opts ...option.RequestOption) (*websocket.Conn, error) {
	return s.connect(ctx, "ws/markets", opts)
}

// ConnectExplorer opens the explorer stream.
func (s *WebSocketService) ConnectExplorer(ctx context.Context, opts ...option.RequestOption) (*websocket.Conn, error) {
	return s.connect(ctx, "ws/explorer", opts)
}

// ConnectExplorerAlias opens the explorer stream via its shorter path.
func (s *WebSocketService) ConnectExplorerAlias(ctx context.Context, opts ...option.RequestOption) (*websocket.Conn, error) {
	return s.connect(ctx, "explorer", opts)
}

func (s *WebSocketService) connect(ctx context.Context, path string, opts []option.RequestOption) (*websocket.Conn, error) {
	cfg, err := requestconfig.NewRequestConfig(ctx, http.MethodGet, path, nil, nil, slices.Concat(s.options, opts)...)
	if err != nil {
		return nil, err
	}
	if cfg.WsToken == "" {
		return nil, errors.New("WebSocket token required")
	}
	base := cfg.BaseURL
	if base == nil {
		base = cfg.DefaultBaseURL
	}
	if base == nil || base.User != nil {
		return nil, errors.New("invalid WebSocket base URL")
	}
	u := base.ResolveReference(cfg.Request.URL)
	switch u.Scheme {
	case "https":
		u.Scheme = "wss"
	case "http":
		u.Scheme = "ws"
	default:
		return nil, errors.New("expected HTTP or HTTPS gateway")
	}
	q := u.Query()
	q.Set("token", cfg.WsToken)
	u.RawQuery = q.Encode()
	// The HTTP client's headers may contain long-lived credentials.
	conn, resp, err := websocket.DefaultDialer.DialContext(ctx, u.String(), nil)
	if err != nil {
		if resp != nil {
			resp.Body.Close()
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errors.New("WebSocket handshake failed")
	}
	return conn, nil
}
