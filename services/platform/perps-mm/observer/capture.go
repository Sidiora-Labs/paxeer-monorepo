package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/observer/read"
	"math/big"
	"os"
	"path/filepath"
	"strconv"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/runner/dry"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

const scope = "public-v1/house-opening"

func opening(v dry.View) (r.State, error) {
	s := r.State{Head: v.Head, Orders: map[string]r.Order{}, Rules: scope}
	for _, a := range v.Orders {
		id := a.OrderId.String()
		raw, err := c.Venue.EncodeResult(c.GetOrderDetailsResult{Details: a})
		if err != nil {
			return s, err
		}
		order, err := r.OpeningOrder(id, raw)
		if err != nil {
			return s, err
		}
		s.Orders[id] = order
	}
	return s, nil
}
func save(path string, x any) error {
	b, err := json.Marshal(x)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(path+".part", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	if _, err = f.Write(b); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(path+".part", path)
}

type archive struct {
	r.Node
	dir string
}

func (a archive) Read(ctx context.Context, h uint64, live []string) (r.Capture, error) {
	b, err := a.Node.Read(ctx, h, live)
	if err != nil {
		return b, err
	}
	return b, save(filepath.Join(a.dir, fmt.Sprint(h)+".json"), b)
}
func (o *observer) evidence(ctx context.Context, h r.Head) (r.Evidence, error) {
	owner := r.Participant(o.house)
	e := r.Evidence{Software: "observer/1", Rules: scope, House: owner, Fair: map[string]string{}}
	_, raw, err := o.View(ctx, h.Height, c.GetAccountArgs{Account: o.house})
	if err != nil {
		return e, err
	}
	e.Accounts = map[string]hexutil.Bytes{owner: raw}
	ids := make([]*big.Int, 18)
	for i := range ids {
		ids[i] = big.NewInt(int64(i))
	}
	x, feed, err := o.View(ctx, h.Height, c.FeedGetPricesArgs{MarketIds: ids})
	if err != nil {
		return e, err
	}
	values := x.(c.FeedGetPricesResult).Value
	if len(values) != len(ids) {
		return e, r.ErrEvidence
	}
	for i, f := range values {
		if f.IndexPrice.Sign() > 0 && f.Fresh {
			e.Fair[strconv.Itoa(i)] = f.IndexPrice.String()
		}
	}
	e.Clock = o.clock()
	e.Extra = []r.Record{{Clock: e.Clock, Input: &r.Input{Source: "1020/getPrices", Sequence: h.Height, Raw: r.Fields{"result": feed.String()}}}}
	return e, nil
}

// The exact reader runs behind head. It never jumps over a failed audit
// to follow the sampled decision stream.
func (o *observer) follow(ctx context.Context, v dry.View) error {
	dir := filepath.Join(o.dir, "blocks")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	j, err := r.Open(filepath.Join(dir, "chain.mmj"))
	if err != nil {
		return err
	}
	defer j.Close()
	seed, err := opening(v)
	if err != nil {
		return err
	}
	reader, err := r.Start(j, seed)
	if err != nil {
		return err
	}
	src := archive{r.Node{Client: o.Client, Observe: o.evidence}, dir}
	for ctx.Err() == nil {
		h := reader.State.Head.Height
		if err = save(filepath.Join(dir, fmt.Sprintf("state-%d.json", h)), reader.State); err != nil {
			return err
		}
		fmt.Printf("checkpoint height=%d open=%d invalid=%t\n", h, len(reader.State.Orders), reader.Invalid)
		if err = reader.Sync(ctx, src, h+1); err != nil {
			fmt.Println("audit interrupted", err)
			if read.Wait(ctx, 15*time.Second) != nil {
				return ctx.Err()
			}
		}
	}
	return ctx.Err()
}
