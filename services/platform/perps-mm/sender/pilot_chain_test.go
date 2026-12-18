package sender

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"syscall"
	"testing"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"
)

// The only IOC signer lives in this opt-in test. Both files are generated
// by proof/fixture.py in a fresh, loopback-only validator home.
func takeBid(t *testing.T, ctx context.Context, rpc *ethclient.Client, home string, pilot common.Address, o c.GetOrderDetailsResultDetails) {
	t.Helper()
	f, err := privateFile(filepath.Join(home, "taker.hex"))
	must(t, err)
	defer f.Close()
	key, err := pilotKey(f)
	must(t, err)
	addr := crypto.PubkeyToAddress(key.PublicKey)
	if addr == pilot {
		t.Fatal("shared account")
	}
	z := new(big.Int)
	arg := c.PlaceOrderArgs{P: c.PlaceOrderArgsP{MarketId: z, TimeInForce: 1, SizeUsd: o.SizeUsd, Leverage: dollars(1), LimitPrice: o.LimitPrice, TriggerPrice: z, AcceptablePrice: z, CollateralAmount: z, TakeProfitPrice: z, StopLossPrice: z, Deadline: o.Deadline}}
	data, err := c.Venue.EncodeCall(arg)
	must(t, err)
	n, err := rpc.NonceAt(ctx, addr, nil)
	must(t, err)
	fee, err := rpc.SuggestGasPrice(ctx)
	must(t, err)
	dst := common.HexToAddress(c.Perps)
	tx, err := types.SignTx(types.NewTransaction(n, dst, z, 700000, fee, data), types.LatestSignerForChainID(big.NewInt(125)), key)
	must(t, err)
	must(t, rpc.SendTransaction(ctx, tx))
	for {
		r, err := rpc.TransactionReceipt(ctx, tx.Hash())
		if errors.Is(err, ethereum.NotFound) {
			time.Sleep(50 * time.Millisecond)
			continue
		}
		must(t, err)
		t.Log("taker", addr, tx.Hash(), r.BlockNumber, r.Status)
		for _, l := range r.Logs {
			v, _ := c.Venue.DecodeEvent(l.Topics, l.Data)
			if fill, ok := v.(c.Fill); ok && fill.Maker == pilot && fill.Taker == addr && fill.MakerOrderId.Cmp(o.OrderId) == 0 && r.Status == 1 {
				t.Logf("fill %+v", fill)
				return
			}
		}
		t.Fatal("missing fill")
	}
}

func TestPilotChain(t *testing.T) {
	home := os.Getenv("MM_FIXTURE")
	if home == "" {
		t.Skip("private validator only")
	}
	if _, err := os.Stat(filepath.Join(home, ".localnode")); err != nil {
		t.Fatal("missing fixture marker")
	}
	cfg := PilotDefaults()
	cfg.RPC = os.Getenv("MM_LOOPBACK")
	if !regexp.MustCompile(`^http://127\.0\.0\.1:[0-9]+$`).MatchString(cfg.RPC) {
		t.Fatal("need loopback")
	}
	cfg.KeyFile = filepath.Join(home, "pilot.hex")
	cfg.Directory = filepath.Join(home, "proof")
	cfg.CapitalUSD = 10000
	cfg.Levels = 3
	cfg.LevelUSD = 200
	cfg.MaxPositionUSD = 5000
	cfg.MaxTransactions = 72
	cfg.QuoteSeconds = 900
	cfg.PriceSeconds = 15
	cfg.DailyPPM = 100
	cfg.TotalPPM = 300
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Minute)
	defer cancel()
	rpc, err := ethclient.DialContext(ctx, cfg.RPC)
	must(t, err)
	defer rpc.Close()
	f, err := privateFile(cfg.KeyFile)
	must(t, err)
	key, err := pilotKey(f)
	must(t, err)
	must(t, f.Close())
	owner := crypto.PubkeyToAddress(key.PublicKey)
	cfg.Account = owner.Hex()
	cfg.EnrollNonce = 2
	if os.Getenv("MM_CRASH") == "1" {
		count := 0
		_, err := runPilot(ctx, cfg, "quote", func() {
			count++
			if count == 3 {
				must(t, syscall.Kill(os.Getpid(), syscall.SIGKILL))
			}
		})
		t.Fatal("did not crash", err)
	}
	journal := func() pilotJournal {
		raw, err := os.ReadFile(filepath.Join(cfg.Directory, "journal.json"))
		must(t, err)
		var j pilotJournal
		must(t, json.Unmarshal(raw, &j))
		return j
	}
	snap := func() bookState {
		p := pilot{rpc: rpc, owner: owner, state: journal()}
		s, err := p.snapshot(ctx)
		must(t, err)
		return s
	}
	drive := func(price int64) {
		path := filepath.Join(home, "btc")
		must(t, os.WriteFile(path+".next", []byte(fmt.Sprint(price)), 0600))
		must(t, os.Rename(path+".next", path))
		for start := time.Now(); time.Since(start) < 45*time.Second; time.Sleep(250 * time.Millisecond) {
			v, err := readAt[c.FeedGetPriceResult](ctx, rpc, nil, c.FeedGetPriceArgs{MarketId: new(big.Int)})
			must(t, err)
			if v.Value.Fresh && v.Value.IndexPrice.Cmp(dollars(price)) == 0 {
				t.Log("feed", price, v.Value.Height, v.Value.TimestampMs)
				return
			}
		}
		t.Fatal("feed timeout", price)
	}
	run := func(action, halt string, want int) PilotReport {
		t.Helper()
		start := time.Now()
		r, err := RunPilot(ctx, cfg, action)
		t.Logf("%s ms=%d %+v err=%v", action, time.Since(start).Milliseconds(), r, err)
		if halt == "" {
			must(t, err)
		} else if !errors.Is(err, ErrStopped) || r.Halt != halt {
			t.Fatal("expected", halt)
		}
		if r.Orders != want {
			t.Fatal("expected orders", want)
		}
		return r
	}
	pull := func(n int) {
		h, err := rpc.BlockNumber(ctx)
		must(t, err)
		before := len(journal().Attempts)
		start := time.Now()
		r := run("pull", "", 0)
		elapsed := time.Since(start)
		j := journal()
		if len(j.Attempts)-before != n || j.Pulling {
			t.Fatal("incomplete pull")
		}
		if elapsed > 6*time.Second {
			t.Errorf("pull exceeded six seconds")
		}
		t.Logf("PULL %d %dms %d blocks start=%d end=%d first=%d last=%d", n, elapsed.Milliseconds(), r.Height-h, h, r.Height, j.Attempts[before].Block, j.Attempts[len(j.Attempts)-1].Block)
	}
	race := -1
	if os.Getenv("MM_AFTER_FILL") != "" {
		drive(60000)
		// Continue the same authenticated fixture after a feeder interruption.
		for i, a := range journal().Attempts {
			if a.Reverted {
				race = i
			}
		}
		if race < 0 {
			t.Fatal("missing failed cancel")
		}
		run("resume", "", 6)
		pull(6)
		cfg.Levels = 6
		run("quote", "", 12)
		pull(12)
		cfg.Levels = 3
		run("quote", "", 6)
	} else {
		if os.Getenv("MM_RESUME12") == "" {
			drive(60000)
			if err := os.Mkdir(cfg.Directory, 0700); errors.Is(err, os.ErrExist) {
				if j := journal(); j.Halt != "stale price" || len(j.Attempts) != 0 {
					t.Fatal("expected unused fixture")
				}
				run("reset", "", 0)
			} else {
				must(t, err)
				run("enroll", "", 0)
			}
			run("quote", "", 6)
			if os.Getenv("MM_FAST") == "" {
				drive(60060)
				run("quote", "", 6)
				drive(60120)
				cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestPilotChain$")
				cmd.Env = append(os.Environ(), "MM_CRASH=1")
				out, err := cmd.CombinedOutput()
				if err == nil || cmd.ProcessState.Sys().(syscall.WaitStatus).Signal() != syscall.SIGKILL {
					t.Fatalf("expected kill %v %s", err, out)
				}
				j := journal()
				last := j.Attempts[len(j.Attempts)-1]
				if last.Hash == (common.Hash{}) || last.Block != 0 || len(j.Attempts) != 21 {
					t.Fatal("crash point")
				}
				t.Log("crash", last.Hash, j.Next, len(j.Wave))
			}
			run("resume", "", 6)
			if os.Getenv("MM_FAST") == "" && len(journal().Attempts) != 30 {
				t.Fatal("duplicated replacement")
			}
			pull(6)
			cfg.Levels = 6
			run("quote", "", 12)
		} else {
			cfg.Levels = 6
			run("resume", "", 12)
		}
		pull(12)
		cfg.Levels = 3
		drive(60000)
		run("quote", "", 6)
		s := snap()
		var best c.GetOrderDetailsResultDetails
		for _, o := range s.Orders {
			if o.IsLong && o.Cloid[9] == 1 {
				best = o
			}
		}
		if best.OrderId == nil {
			t.Fatal("missing best bid")
		}
		takeBid(t, ctx, rpc, home, owner, best)
		// The fill landed after enumeration. Put that stale target in the middle.
		for i, o := range s.Orders {
			if o.Cloid == best.Cloid {
				s.Orders[i], s.Orders[2] = s.Orders[2], s.Orders[i]
				break
			}
		}
		dir, err := os.Open(cfg.Directory)
		must(t, err)
		defer dir.Close()
		p := pilot{cfg: cfg, dir: dir, rpc: rpc, key: key, owner: owner, state: journal()}
		p.state.Pulling = true
		start := time.Now()
		must(t, p.cancelWindow(ctx, s.Orders))
		r := run("resume", "", 0)
		t.Logf("FILL_RACE ms=%d start=%d end=%d", time.Since(start).Milliseconds(), s.Head.Number, r.Height)
		race = len(p.state.Attempts) - 4
		if !p.state.Attempts[race].Reverted {
			t.Fatal("missing middle revert")
		}
		run("quote", "", 6)
		if r.Inventory != best.SizeBase.String() || r.IM == "0" {
			t.Fatal("inventory")
		}
	}
	for _, stop := range []struct {
		price  int64
		reason string
	}{{59400, "daily loss"}, {58500, "total loss"}} {
		drive(stop.price)
		r := run("resume", stop.reason, 0)
		before := len(journal().Attempts)
		drive(60000)
		run("quote", stop.reason, 0)
		if _, err := RunPilot(ctx, cfg, "reset"); !errors.Is(err, os.ErrNotExist) {
			t.Fatal("reset without file", err)
		}
		if len(journal().Attempts) != before {
			t.Fatal("wrote after stop")
		}
		if stop.reason == "daily loss" {
			must(t, os.WriteFile(filepath.Join(cfg.Directory, "reset"), []byte(r.StopID), 0600))
			run("reset", "", 0)
			run("quote", "", 6)
		}
	}
	j := journal()
	if j.Halt != "total loss" || j.Next != cfg.EnrollNonce+uint64(len(j.Attempts)) {
		t.Fatal("nonce or latch")
	}
	for i, a := range j.Attempts {
		if a.Reverted != (i == race) || a.Block == 0 || a.Intent.Nonce != uint64(i)+cfg.EnrollNonce || a.Used > a.Intent.Request.Gas {
			t.Fatal("bad receipt", i)
		}
	}
	must(t, (&pilot{rpc: rpc, owner: owner, state: j, cfg: cfg}).nonce(ctx))
}
