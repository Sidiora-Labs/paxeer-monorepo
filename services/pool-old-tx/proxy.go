package main

import (
	"bytes"
	"compress/gzip"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Only small RPC envelopes need inspection. Stream larger traffic untouched.
const inspectLimit = 64 << 10

type key struct{ method, hash string }
type call struct {
	key
	id json.RawMessage
}

func parseCall(b []byte) (call, bool) {
	var fields map[string]json.RawMessage
	var method string
	var params []string
	if json.Unmarshal(b, &fields) != nil || json.Unmarshal(fields["method"], &method) != nil ||
		(method != "eth_getTransactionByHash" && method != "eth_getTransactionReceipt") ||
		json.Unmarshal(fields["params"], &params) != nil || len(params) != 1 {
		return call{}, false
	}
	hash := params[0]
	if len(hash) != 66 || !strings.HasPrefix(hash, "0x") {
		return call{}, false
	}
	if _, err := hex.DecodeString(hash[2:]); err != nil {
		return call{}, false
	}
	id := fields["id"]
	if len(id) == 0 || !strings.ContainsRune(`"n-0123456789`, rune(id[0])) {
		return call{}, false
	}
	return call{key{method, strings.ToLower(hash)}, id}, true
}

func result(b []byte) (value, id json.RawMessage) {
	var fields map[string]json.RawMessage
	if json.Unmarshal(b, &fields) != nil {
		return nil, nil
	}
	if fields["error"] != nil && !bytes.Equal(fields["error"], []byte("null")) {
		return nil, fields["id"]
	}
	return fields["result"], fields["id"]
}

type replayPrefix struct {
	io.Reader
	io.Closer
}

// Reuse the reverse proxy's 32 KiB copy buffer across short RPC replies.
type buffers struct{ sync.Pool }

func (b *buffers) Get() []byte {
	if buf, ok := b.Pool.Get().([]byte); ok {
		return buf
	}
	return make([]byte, 32<<10)
}

func (b *buffers) Put(buf []byte) { b.Pool.Put(buf) }

// Inspect without consuming the body, including chunked input of unknown size.
func peek(body *io.ReadCloser) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(*body, inspectLimit+1))
	*body = replayPrefix{io.MultiReader(bytes.NewReader(b), *body), *body}
	if len(b) > inspectLimit {
		return nil, err
	}
	return b, err
}

type helper struct {
	pool             *url.URL
	transport, fresh *http.Transport
	archive          *url.URL
	buffers          buffers
	memory
}

func newHelper(pool, archive *url.URL) *helper {
	return &helper{
		pool: pool, archive: archive,
		// Retire sockets before the pool front closes them at 75s; sends cannot be retried.
		transport: &http.Transport{DisableCompression: true, MaxIdleConnsPerHost: 64, IdleConnTimeout: 30 * time.Second},
		fresh:     &http.Transport{DisableCompression: true, DisableKeepAlives: true},
		memory:    memory{entries: make(map[key]*entry), pending: make(map[key]*flight)},
	}
}

func (h *helper) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h.requests.Add(1)
	proxy := httputil.ReverseProxy{
		Transport:  h.transport,
		BufferPool: &h.buffers,
		Rewrite: func(p *httputil.ProxyRequest) {
			p.Out.URL.RawQuery = p.In.URL.RawQuery
			p.SetURL(h.pool)
			p.Out.Host = p.In.Host
			for _, name := range []string{"Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto"} {
				if values := p.In.Header.Values(name); values != nil {
					p.Out.Header[name] = values
				}
			}
			p.Out.GetBody = nil
		},
	}
	// RoundTrip never follows redirects. A non-rewindable body prevents retries
	// even with Idempotency-Key. Bodyless calls use a fresh connection instead.
	if r.ContentLength == 0 {
		proxy.Transport = h.fresh
	}
	if r.Method == http.MethodPost && r.ContentLength != 0 && r.ContentLength <= inspectLimit && r.Header.Get("Content-Encoding") == "" {
		b, err := peek(&r.Body)
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if c, ok := parseCall(b); ok {
			proxy.ModifyResponse = func(resp *http.Response) error { return h.replaceNull(resp, c) }
		}
	}
	proxy.ServeHTTP(w, r)
}

func (h *helper) replaceNull(resp *http.Response, c call) error {
	if resp.StatusCode != http.StatusOK || resp.ContentLength > inspectLimit {
		return nil
	}
	b, err := peek(&resp.Body)
	if err != nil {
		return err
	}
	switch resp.Header.Get("Content-Encoding") {
	case "", "identity":
	case "gzip":
		z, err := gzip.NewReader(bytes.NewReader(b))
		if err != nil {
			return nil
		}
		defer z.Close()
		b, err = io.ReadAll(io.LimitReader(z, inspectLimit+1))
		if err != nil || len(b) > inspectLimit {
			return nil
		}
	default:
		return nil
	}
	if value, _ := result(b); !bytes.Equal(value, []byte("null")) {
		return nil
	}
	h.nulls.Add(1)
	found := h.lookup(resp.Request.Context(), c.key)
	if found == nil {
		return nil
	}
	// Keep the original ID token, including arbitrary-precision numbers and escapes.
	prefix := append([]byte(`{"jsonrpc":"2.0","id":`), c.id...)
	prefix = append(prefix, `,"result":`...)
	_ = resp.Body.Close()
	resp.Body = io.NopCloser(io.MultiReader(bytes.NewReader(prefix), bytes.NewReader(found), strings.NewReader("}")))
	resp.ContentLength = int64(len(prefix) + len(found) + 1)
	resp.Header.Set("Content-Length", strconv.FormatInt(resp.ContentLength, 10))
	for _, k := range []string{"Content-Encoding", "ETag", "Content-MD5", "Digest", "Last-Modified"} {
		resp.Header.Del(k)
	}
	return nil
}
