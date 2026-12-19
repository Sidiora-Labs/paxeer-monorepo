package main

import (
	"context"
	"encoding/json"
	"flag"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tools/kstream/client"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tools/kstream/internal/feed"
	"log"
	"os"
	"time"
)

func main() {
	url := flag.String("url", "ws://127.0.0.1:9444/ws", "stream")
	path := flag.String("token", "tokens", "single product token file")
	next := flag.Uint64("from", 1, "inclusive sequence")
	rpc := flag.String("rpc", "", "committed EVM RPC")
	height := flag.Uint64("height", 0, "trusted first EVM block")
	first := flag.Uint64("first", 1, "first sequence at height")
	flag.Parse()
	token, err := feed.Secret(*path)
	if err != nil {
		log.Fatal(err)
	}
	enc := json.NewEncoder(os.Stdout)
	c := client.Client{URL: *url, Token: token, Next: *next, Handle: func(e client.Event) error {
		return enc.Encode(struct {
			Received int64
			Event    client.Event
		}{time.Now().UnixNano(), e})
	}}
	if *rpc != "" {
		r := client.Reconciler{RPC: *rpc, Next: *first, Height: *height, Apply: func(row client.Result) error {
			if row.Seq < c.Next {
				return nil
			}
			return enc.Encode(struct {
				Received int64
				Refill   client.Result
			}{time.Now().UnixNano(), row})
		}}
		c.Refill = r.Refill
	}
	log.Fatal(c.Run(context.Background()))
}
