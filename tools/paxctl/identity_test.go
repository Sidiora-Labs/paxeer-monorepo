package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/urfave/cli/v3"
)

func TestChainIdentity(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var q struct {
			ID     int
			Method string
		}
		if json.NewDecoder(r.Body).Decode(&q) != nil || q.Method != "eth_chainId" {
			t.Error("expected eth_chainId")
			http.Error(w, "invalid request", 400)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%d,"result":"0x7d"}`, q.ID)
	}))
	defer s.Close()
	var out bytes.Buffer
	child := cli.Command{Name: chainIDCmd.Name, Action: chainIDCmd.Action, Writer: &out}
	cmd := cli.Command{Name: "paxctl", Commands: []*cli.Command{&child}}
	if err := cmd.Run(context.Background(), []string{"paxctl", "chain-id", s.URL}); err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(out.String()) != "125" {
		t.Fatalf("unexpected ID %q", out.String())
	}
}
