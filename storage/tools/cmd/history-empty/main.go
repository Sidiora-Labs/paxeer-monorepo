// Command history-empty compares retained history against an independent,
// verified replay. A key query alone cannot distinguish empty from absent.
package main

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/kv"
)

var client = &http.Client{Timeout: 30 * time.Second}

func read(endpoint, store string, prefix []byte, height int64) (map[string]bool, error) {
	h := strconv.FormatInt(height, 10)
	params := map[string]any{"path": "/store/" + store + "/subspace", "height": h, "prove": false}
	// An unbounded iterator needs nil, not an explicit zero-length start.
	if len(prefix) > 0 {
		params["data"] = fmt.Sprintf("%X", prefix)
	}
	req, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "abci_query",
		"params": params,
	})
	if err != nil {
		return nil, err
	}
	resp, err := client.Post(endpoint, "application/json", bytes.NewReader(req))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %s", resp.Status)
	}
	var reply struct {
		Error  json.RawMessage
		Result struct {
			Response struct {
				Code   uint32
				Height string
				Value  []byte
			}
		}
	}
	if err := json.NewDecoder(resp.Body).Decode(&reply); err != nil {
		return nil, err
	}
	r := reply.Result.Response
	if len(reply.Error) > 0 || r.Code != 0 || r.Height != h {
		return nil, fmt.Errorf("ABCI query failed at %s (height %q, code %d, error %s)", h, r.Height, r.Code, reply.Error)
	}
	var pairs kv.Pairs
	if err := pairs.Unmarshal(r.Value); err != nil {
		return nil, err
	}
	empty := make(map[string]bool, len(pairs.Pairs))
	for _, p := range pairs.Pairs {
		if !bytes.HasPrefix(p.Key, prefix) {
			return nil, fmt.Errorf("unexpected key outside prefix")
		}
		empty[string(p.Key)] = len(p.Value) == 0
	}
	return empty, nil
}

func scan(node, reference, store string, prefix []byte, from, to int64) (int, error) {
	n := 0
	for height := from; ; height++ {
		want, err := read(reference, store, prefix, height)
		if err != nil {
			return n, fmt.Errorf("reference at %d: %w", height, err)
		}
		got, err := read(node, store, prefix, height)
		if err != nil {
			return n, fmt.Errorf("node at %d: %w", height, err)
		}
		for key, empty := range want {
			if empty && !got[key] {
				_, present := got[key]
				fmt.Printf("height=%d store=%s key=%X present=%t expected=empty\n", height, store, key, present)
				n++
			}
		}
		if height == to {
			return n, nil
		}
	}
}

func main() {
	node := flag.String("node", "", "ABCI RPC URL of the node under inspection")
	ref := flag.String("reference", "", "ABCI RPC URL of a verified replay of the same chain")
	store := flag.String("store", "", "one store name")
	start := flag.Int64("from", 0, "first retained height (inclusive)")
	end := flag.Int64("to", 0, "last retained height (inclusive)")
	raw := flag.String("prefix", "", "optional hex key prefix to limit response size")
	flag.Parse()
	prefix, err := hex.DecodeString(*raw)
	if err != nil || *node == "" || *ref == "" || *ref == *node || *store == "" || *start < 1 || *end < *start {
		flag.Usage()
		os.Exit(2)
	}
	t := time.Now()
	n, err := scan(*node, *ref, *store, prefix, *start, *end)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
	fmt.Printf("store=%s heights=%d mismatches=%d elapsed_ms=%d\n", *store, *end-*start+1, n, time.Since(t).Milliseconds())
	if n > 0 {
		os.Exit(1)
	}
}
