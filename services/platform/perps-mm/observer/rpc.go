package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

var denied = errors.New("dry read denied")

type client struct {
	url            string
	http           *http.Client
	slots          chan struct{}
	mu             sync.Mutex
	next           time.Time
	calls, retries atomic.Uint64
}

func newClient(url string) *client {
	return &client{url: url, slots: make(chan struct{}, 3), http: &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return denied }}}
}
func allowed(method string, args []any) bool {
	switch method {
	case "eth_chainId":
		return len(args) == 0
	case "eth_getTransactionReceipt":
		if len(args) == 1 {
			_, ok := args[0].(common.Hash)
			return ok
		}
	case "eth_getBlockByNumber":
		if len(args) != 2 {
			return false
		}
		tag, _ := args[0].(string)
		_, err := hexutil.DecodeUint64(tag)
		_, ok := args[1].(bool)
		return ok && (err == nil || tag == "latest")
	case "eth_getLogs":
		if len(args) != 1 {
			return false
		}
		f, _ := args[0].(map[string]any)
		for _, k := range []string{"fromBlock", "toBlock"} {
			v, _ := f[k].(string)
			if _, err := hexutil.DecodeUint64(v); err != nil {
				return false
			}
		}
		return len(f) == 3
	case "eth_call":
		if len(args) != 2 {
			return false
		}
		tag, _ := args[1].(string)
		if _, err := hexutil.DecodeUint64(tag); err != nil {
			return false
		}
		msg, _ := args[0].(map[string]any)
		if len(msg) != 2 {
			return false
		}
		data, _ := msg["data"].(hexutil.Bytes)
		switch msg["to"] {
		case common.HexToAddress(c.Perps):
			_, v, err := c.Venue.DecodeCall(data)
			if err != nil {
				return false
			}
			switch v.(type) {
			case c.GetOrderDetailsArgs, c.GetUserOrderIdsArgs, c.GetAccountArgs, c.GetMarketConfigArgs, c.GetMarkPriceDetailsArgs, c.GetPositionDetailsArgs, c.GetUserPositionIdsArgs:
				return true
			}
		case common.HexToAddress(c.Feed):
			_, v, err := c.PriceFeed.DecodeCall(data)
			_, ok := v.(c.FeedGetPricesArgs)
			return ok && err == nil
		}
	}
	return false
}
func wait(ctx context.Context, d time.Duration) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(d):
		return nil
	}
}
func (p *client) CallContext(ctx context.Context, out any, method string, args ...any) error {
	if !allowed(method, args) {
		return denied
	}
	if args == nil {
		args = []any{}
	}
	payload, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": args})
	if err != nil {
		return denied
	}
	for attempt := 0; attempt < 5; attempt++ {
		if attempt > 0 {
			p.retries.Add(1)
			if err = wait(ctx, time.Second<<(attempt-1)); err != nil {
				return err
			}
		}
		select {
		case p.slots <- struct{}{}:
		case <-ctx.Done():
			return ctx.Err()
		}
		err = p.once(ctx, out, payload)
		<-p.slots
		if err == nil {
			return nil
		}
	}
	return fmt.Errorf("%s: %w", method, err)
}
func (p *client) once(ctx context.Context, out any, payload []byte) error {
	req, err := http.NewRequestWithContext(ctx, "POST", p.url, bytes.NewReader(payload))
	if err != nil {
		return denied
	}
	req.Header.Set("Content-Type", "application/json")
	p.mu.Lock()
	if err = wait(ctx, time.Until(p.next)); err != nil {
		p.mu.Unlock()
		return err
	}
	p.next = time.Now().Add(115 * time.Millisecond)
	p.calls.Add(1)
	p.mu.Unlock()
	resp, err := p.http.Do(req)
	if err != nil {
		return errors.New("transport unavailable")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var env struct {
		ID     int
		Result json.RawMessage
		Error  *struct{ Code int }
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 32<<20)).Decode(&env) != nil || env.ID != 1 {
		return errors.New("invalid response")
	}
	if env.Error != nil {
		return fmt.Errorf("rpc error %d", env.Error.Code)
	}
	if len(env.Result) == 0 || string(env.Result) == "null" {
		return errors.New("missing result")
	}
	return json.Unmarshal(env.Result, out)
}
func (p *client) view(ctx context.Context, h uint64, args any) (any, hexutil.Bytes, error) {
	codec, to := c.Venue, c.Perps
	if _, ok := args.(c.FeedGetPricesArgs); ok {
		codec, to = c.PriceFeed, c.Feed
	}
	data, err := codec.EncodeCall(args)
	if err != nil {
		return nil, nil, err
	}
	var raw hexutil.Bytes
	err = p.CallContext(ctx, &raw, "eth_call", map[string]any{"to": common.HexToAddress(to), "data": hexutil.Bytes(data)}, hexutil.EncodeUint64(h))
	if err != nil {
		return nil, nil, fmt.Errorf("%T: %w", args, err)
	}
	v, err := codec.DecodeResult(args, raw)
	return v, raw, err
}
