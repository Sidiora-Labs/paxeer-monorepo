package sender

import (
	"context"
	"fmt"
	"math/big"
	"sync"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

const priceRereadLimit = 2 * time.Second

func rereadEligible(p *pilot, s bookState, trip string) bool {
	return trip == "stale price" && s.validAtReadStart && !p.rereadUsed && p.state.Halt == "" &&
		!p.stopped() && s.chainFresh && s.markFresh && s.Feed.Sources > 0 && s.Feed.IndexPrice.Sign() > 0 && s.Mark.Sign() > 0
}

func rereadAges(first, candidate stalePriceAges) stalePriceAges {
	if candidate.SourceAgeMS > candidate.SourceBoundMS || candidate.PinnedHeadAgeMS > candidate.HeadBoundMS {
		return candidate
	}
	return first
}

// reread obtains a complete price frame at one newer, stable block. It never
// changes orders or journal state, and all failures fall through to the pull.
func (p *pilot) reread(parent context.Context, first bookState) bool {
	started := time.Now()
	ctx, cancel := context.WithTimeout(parent, priceRereadLimit)
	defer cancel()
	status := "failed"
	firstAges := first.freshnessAges(p.cfg, uint64(started.UnixMilli()))
	freshAges := firstAges
	defer func() {
		fmt.Printf("price reread %s first_age_ms=%d fresh_age_ms=%d pin_age_ms=%d took_ms=%d\n",
			status, firstAges.SourceAgeMS,
			freshAges.SourceAgeMS, freshAges.PinnedHeadAgeMS, time.Since(started).Milliseconds())
	}()

	h, err := headAt(ctx, p.rpc, "latest")
	if err != nil || h.Number < first.Head.Number || h.Number == first.Head.Number && h.Hash != first.Head.Hash {
		return false
	}
	n := new(big.Int).SetUint64(uint64(h.Number))
	var (
		feed    c.FeedGetPriceResult
		feedErr error
		mark    c.GetMarkPriceDetailsResult
		markErr error
	)
	var reads sync.WaitGroup
	reads.Add(2)
	go func() {
		defer reads.Done()
		feed, feedErr = readAt[c.FeedGetPriceResult](ctx, p.rpc, n, c.FeedGetPriceArgs{MarketId: big.NewInt(0)})
	}()
	go func() {
		defer reads.Done()
		mark, markErr = readAt[c.GetMarkPriceDetailsResult](ctx, p.rpc, n, c.GetMarkPriceDetailsArgs{MarketId: big.NewInt(0)})
	}()
	reads.Wait()
	if feedErr != nil || markErr != nil {
		return false
	}
	check, err := headAt(ctx, p.rpc, hexutil.EncodeBig(n))
	if err != nil || check.Hash != h.Hash {
		return false
	}

	now := uint64(time.Now().UnixMilli())
	if err := quote.PilotIndex(0, uint64(h.Number), uint64(h.Timestamp)*1000, now, p.cfg.PriceSeconds*1000, first.Market, feed.Value, mark); err != nil {
		candidate := (bookState{Head: h, Feed: feed.Value}).freshnessAges(p.cfg, now)
		selected := rereadAges(firstAges, candidate)
		if selected != firstAges {
			freshAges = selected
			p.staleAges, p.haveStale = freshAges, true
			status = "old"
		}
		return false
	}
	fresh := bookState{Head: h, Mark: mark.MarkPrice, Feed: feed.Value}
	freshAges = fresh.freshnessAges(p.cfg, now)
	if !fresh.freshAt(p.cfg, now) {
		selected := rereadAges(firstAges, freshAges)
		if selected != firstAges {
			freshAges = selected
			p.staleAges, p.haveStale = freshAges, true
			status = "old"
		}
		return false
	}
	p.priceUntil = time.UnixMilli(int64(feed.Value.TimestampMs + p.cfg.PriceSeconds*1000))
	p.rereadUsed = true
	p.haveStale = false
	status = "ok"
	return true
}
