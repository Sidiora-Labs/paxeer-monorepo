package evmrpc

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
)

// Only split independent reads with IDs. Let geth handle notifications,
// mixed batches, invalid envelopes and limits through its usual batch path.
func parallelReads(next http.Handler, cfg RPCEndpointConfig) http.Handler {
	width := 4
	if cfg.simulationLimit > 0 {
		width = min(width, cfg.simulationLimit)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if width < 2 || r.Method != http.MethodPost || r.ContentLength > paxLegacyHTTPMaxBody || r.Header.Get("Content-Type") != "application/json" {
			next.ServeHTTP(w, r)
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, paxLegacyHTTPMaxBody+1))
		if err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		original := r.Body
		defer original.Close()
		r.Body = io.NopCloser(io.MultiReader(bytes.NewReader(body), original))
		trimmed := bytes.TrimSpace(body)
		var items []json.RawMessage
		if len(body) > paxLegacyHTTPMaxBody || len(trimmed) == 0 || trimmed[0] != '[' || json.Unmarshal(body, &items) != nil || len(items) < 2 || (cfg.batchItemLimit > 0 && len(items) > cfg.batchItemLimit) {
			next.ServeHTTP(w, r)
			return
		}
		ids := make([]json.RawMessage, len(items))
		for i, item := range items {
			var msg struct {
				JSONRPC           string
				Method            string
				ID, Result, Error json.RawMessage
			}
			if json.Unmarshal(item, &msg) != nil || msg.JSONRPC != "2.0" || len(msg.ID) == 0 || msg.ID[0] == '{' || msg.ID[0] == '[' || msg.Result != nil || msg.Error != nil {
				next.ServeHTTP(w, r)
				return
			}
			switch msg.Method {
			case "eth_call", "eth_getBalance", "eth_getCode", "eth_getStorageAt", "eth_blockNumber", "eth_estimateGas":
			default:
				next.ServeHTTP(w, r)
				return
			}
			ids[i] = msg.ID
		}
		// Process a bounded window so a response-size cutoff also bounds
		// speculative work. Geth counts result bytes including the crossing item.
		answers := make([]json.RawMessage, len(items))
		size := 0
		for start := 0; start < len(items); start += width {
			if r.Context().Err() != nil {
				return
			}
			end := min(start+width, len(items))
			var wg sync.WaitGroup
			for i := start; i < end; i++ {
				if cfg.batchResponseSizeLimit > 0 && size > cfg.batchResponseSizeLimit {
					answers[i] = tooLarge(ids[i])
					continue
				}
				wg.Go(func() {
					req := r.Clone(r.Context())
					req.Body = io.NopCloser(bytes.NewReader(items[i]))
					req.ContentLength = int64(len(items[i]))
					rec := httptest.NewRecorder()
					next.ServeHTTP(rec, req)
					answers[i] = rec.Body.Bytes()
				})
			}
			wg.Wait()
			for i := start; i < end; i++ {
				if cfg.batchResponseSizeLimit > 0 && size > cfg.batchResponseSizeLimit {
					answers[i] = tooLarge(ids[i])
					continue
				}
				var response struct{ Result json.RawMessage }
				if json.Unmarshal(answers[i], &response) != nil {
					http.Error(w, "invalid RPC response", 500)
					return
				}
				size += len(response.Result)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		// Geth marshals a size-limit error directly, without the newline
		// appended by the normal streaming encoder.
		if cfg.batchResponseSizeLimit > 0 && size > cfg.batchResponseSizeLimit {
			data, err := json.Marshal(answers)
			if err != nil {
				http.Error(w, "invalid RPC response", 500)
				return
			}
			_, _ = w.Write(data)
			return
		}
		_ = json.NewEncoder(w).Encode(answers)
	})
}

func tooLarge(id json.RawMessage) json.RawMessage {
	return append(append([]byte(`{"jsonrpc":"2.0","id":`), id...), `,"error":{"code":-32003,"message":"response too large"}}`...)
}
