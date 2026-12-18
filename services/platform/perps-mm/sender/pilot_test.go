package sender

import (
	"context"
	"errors"
	"math/big"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
)

func TestPilotKeyAndLock(t *testing.T) {
	cfg := PilotDefaults()
	cfg.Directory = t.TempDir()
	cfg.KeyFile = filepath.Join(cfg.Directory, "pilot")
	key, err := crypto.GenerateKey()
	must(t, err)
	cfg.Account = crypto.PubkeyToAddress(key.PublicKey).Hex()
	cfg.RPC = "unreachable"
	must(t, crypto.SaveECDSA(cfg.KeyFile, key))
	file, err := privateFile(cfg.KeyFile)
	must(t, err)
	defer file.Close()
	must(t, syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB))
	if _, err := RunPilot(context.Background(), cfg, "quote"); !errors.Is(err, syscall.EWOULDBLOCK) {
		t.Fatalf("second signer: %v", err)
	}
	must(t, os.Symlink(cfg.KeyFile, cfg.KeyFile+".link"))
	if _, err = privateFile(cfg.KeyFile + ".link"); err == nil {
		t.Fatal("followed link")
	}
	must(t, os.Chmod(cfg.KeyFile, 0644))
	if _, err = privateFile(cfg.KeyFile); err == nil {
		t.Fatal("accepted public key file")
	}
}

func TestPilotIncident(t *testing.T) {
	cfg := PilotDefaults()
	cfg.Directory = t.TempDir()
	dir, err := os.Open(cfg.Directory)
	must(t, err)
	defer dir.Close()
	p := pilot{dir: dir, cfg: cfg}
	p.stop("daily loss")
	old := p.state.StopID
	path := filepath.Join(cfg.Directory, "reset")
	must(t, os.WriteFile(path, []byte("yes"), 0600))
	if p.reset() == nil || p.state.Halt == "" {
		t.Fatal("unbound reset")
	}
	must(t, os.WriteFile(path, []byte(old), 0600))
	must(t, p.reset())
	if _, err = os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("reset not consumed")
	}
	p.state.Epoch++
	p.stop("daily loss")
	must(t, os.WriteFile(path, []byte(old), 0600))
	if p.reset() == nil {
		t.Fatal("reused reset")
	}
}

func TestPilotLossBoundaries(t *testing.T) {
	cfg := PilotDefaults()
	now := time.Now()
	s := bookState{Mark: dollars(60000)}
	s.Head.Timestamp = hexutil.Uint64(now.Unix())
	s.Head.Number = 1
	s.Feed = c.FeedGetPriceResultValue{IndexPrice: s.Mark, Sources: 1, Fresh: true, TimestampMs: uint64(now.UnixMilli())}
	s.Account = c.GetAccountResultState{EquityUsd: dollars(10000), Collateral: big.NewInt(10000000000), InitialMarginUsd: new(big.Int), MaintenanceMarginUsd: new(big.Int)}
	p := pilot{cfg: cfg, state: pilotJournal{Started: now.Unix(), Open: dollars(10000), Peak: dollars(10000), GasUSD: dollars(10)}}
	_, trip, err := p.observe(s)
	must(t, err)
	if trip != "daily loss" {
		t.Fatal(trip)
	}
	p.state.GasUSD = new(big.Int)
	p.state.Peak = dollars(10020)
	_, trip, err = p.observe(s)
	must(t, err)
	if trip != "total loss" {
		t.Fatal(trip)
	}
	p.state.Peak = dollars(10000)
	s.Feed.Fresh = false
	_, trip, err = p.observe(s)
	must(t, err)
	if trip != "stale price" {
		t.Fatal(trip)
	}
}

func TestPilotStopsBeforeSigning(t *testing.T) {
	p := pilot{cfg: PilotDefaults(), state: pilotJournal{Pulling: true}}
	s := bookState{Mark: dollars(60000)}
	s.Head.Timestamp = hexutil.Uint64(time.Now().Unix())
	s.Feed = c.FeedGetPriceResultValue{IndexPrice: s.Mark, Sources: 1, Fresh: true, TimestampMs: uint64(time.Now().UnixMilli())}
	if err := p.approve(s, Request{Deadline: uint64(s.Head.Timestamp) + 10, Limit: dollars(59900).String(), Buy: true}); !errors.Is(err, ErrApproval) {
		t.Fatal(err)
	}
}
