package l18

import (
	"context"
	"errors"
	"math/big"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
)

func TestExactSyntheticArithmetic(t *testing.T) {
	for _, raw := range []string{"-1", "01", "1e6", "1.0", strings.Repeat("9", 79), "115792089237316195423570985008687907853269984665640564039457584007913129639936"} {
		if _, e := amount(raw); !errors.Is(e, ErrInvalid) {
			t.Fatalf("accepted %q", raw)
		}
	}
	n, e := Cashback("100000000", 10, "1000000")
	if e != nil || n != "100000" {
		t.Fatalf("cashback %s %v", n, e)
	}
	for _, tc := range []struct{ remaining, claimed, balance, want string }{{"10", "0", "1", "3"}, {"7", "1", "1", "3"}, {"4", "2", "1", "4"}} {
		n, e := EpochShare("10", tc.remaining, "3", tc.claimed, tc.balance, false)
		if e != nil || n != tc.want {
			t.Fatalf("share %+v got %s %v", tc, n, e)
		}
	}
	if n, e := EpochShare("10", "0", "3", "3", "1", true); e != nil || n != "0" {
		t.Fatalf("already-claimed final holder %s %v", n, e)
	}
	if _, e := EpochShare("10", "11", "3", "0", "1", false); e == nil {
		t.Fatal("overfunded epoch accepted")
	}
	if c := StrategyCapability(2, false); c.Available || c.Reason == "" {
		t.Fatal(c)
	}
	if c := StrategyCapability(99, true); c.Available || c.Strategy != "UNSUPPORTED" {
		t.Fatal(c)
	}
	if RewardSettlementCapability().Available || SharingCapability().Available {
		t.Fatal("invented authority")
	}
}

func TestCashbackEligibleFeeShare(t *testing.T) {
	fill := func(side, usdl, token, fee string) accounting.FillV1 {
		f := accounting.FillV1{Side: side, USDLAmountRaw: usdl, TokenAmountRaw: token, FeeRaw: fee}
		if side == "buy" {
			usdlInt, _ := new(big.Int).SetString(usdl, 10)
			feeInt, _ := new(big.Int).SetString(fee, 10)
			net := new(big.Int).Sub(usdlInt, feeInt).String()
			f.PricedInputRaw = &usdl
			f.AMMInputAfterFeeRaw = &net
			f.InputDerivationQuality = "exact"
		}
		return f
	}
	for _, tc := range []struct {
		name, side, usdl, token, fee, want string
	}{
		{"buy 3 percent", "buy", "100000", "1", "3000", "300"},
		{"buy 0.39 percent", "buy", "100000", "1", "390", "39"},
		{"buy zero fee", "buy", "100000", "1", "0", "0"},
		{"one percent below fee share", "buy", "1000", "1", "200", "8"},
		{"sell 3 percent", "sell", "100000", "100000", "3000", "309"},
		{"sell 0.39 percent rounds down", "sell", "100000", "100000", "390", "39"},
		{"token equals fee", "sell", "100000", "3000", "3000", "0"},
		{"last unit rounds down", "sell", "1", "10000", "1", "0"},
		{"large integers", "buy", "1000000000000000000000000000000", "1", "3900000000000000000000000000", "390000000000000000000000000"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := Program{CashbackBPS: 100, AwardCapRaw: "115792089237316195423570985008687907853269984665640564039457584007913129639935", CashbackFeeShareBPS: 1000}
			got, err := CashbackEligible(fill(tc.side, tc.usdl, tc.token, tc.fee), p)
			if err != nil || got != tc.want {
				t.Fatalf("got %s, want %s, err %v", got, tc.want, err)
			}
		})
	}
	p := Program{CashbackBPS: 100, AwardCapRaw: "7"}
	got, err := CashbackEligible(fill("buy", "1000", "1", "10"), p)
	if err != nil || got != "7" {
		t.Fatalf("award cap got %s %v", got, err)
	}
	legacy, err := CashbackEligible(fill("buy", "1000", "1", "10"), Program{CashbackBPS: 100, AwardCapRaw: "999"})
	if err != nil || legacy != "9" {
		t.Fatalf("legacy got %s %v", legacy, err)
	}
}

func TestMissingCreatorDependenciesReturnUnavailable(t *testing.T) {
	ctx := context.Background()
	for _, creator := range []*Creator{nil, NewCreator(nil, time.Now)} {
		if _, e := creator.Preview(ctx, "1", actorA); !errors.Is(e, ErrUnavailable) {
			t.Fatalf("preview without provider: %v", e)
		}
		if _, e := creator.PrepareClaim(ctx, "1", actorA, actorA); !errors.Is(e, ErrUnavailable) {
			t.Fatalf("claim without provider: %v", e)
		}
		if _, e := creator.ClaimReceipt(ctx, "0x"+strings.Repeat("a", 64), actorB, actorA); !errors.Is(e, ErrUnavailable) {
			t.Fatalf("receipt without provider: %v", e)
		}
	}
	creator := NewCreator(nil, nil)
	if _, e := creator.PrepareClaim(ctx, "1", actorA, actorA); !errors.Is(e, ErrUnavailable) {
		t.Fatalf("claim without clock: %v", e)
	}
	var ledger *Ledger
	if _, e := ledger.PrepareEpochClaim(ctx, creator, "1", "1", actorA); !errors.Is(e, ErrUnavailable) {
		t.Fatalf("epoch claim without clock: %v", e)
	}
}
