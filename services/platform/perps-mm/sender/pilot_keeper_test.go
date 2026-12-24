package sender

import (
	"context"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/crypto"
)

func TestKeeperChild(t *testing.T) {
	path := os.Getenv("KEEPER_CHILD_MARKER")
	if path == "" {
		return
	}
	if err := os.WriteFile(path, []byte("started"), 0600); err != nil {
		os.Exit(2)
	}
	os.Exit(0)
}

func TestKeeperChildOutput(t *testing.T) {
	if os.Getenv("KEEPER_CHILD_OUTPUT") != "1" {
		return
	}
	fmt.Println("keeper-child-known-line")
	os.Exit(0)
}

func TestKeeperRowOut(t *testing.T) {
	keyPath, account := keeperTestKey(t)
	cfg := PilotDefaults()
	cfg.KeyFile, cfg.Account = keyPath, account
	cfg.Directory = t.TempDir()
	cfg.RPC = "http://127.0.0.1:1"
	child := exec.Command(os.Args[0], "-test.run", "^TestKeeperChildOutput$")
	child.Env = append(os.Environ(), "KEEPER_CHILD_OUTPUT=1")
	old := os.Stdout
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	os.Stdout = w
	err = RunKept(context.Background(), cfg, child)
	_ = w.Close()
	os.Stdout = old
	b, _ := io.ReadAll(r)
	_ = r.Close()
	if !strings.Contains(string(b), "keeper-child-known-line") {
		t.Fatalf("child output missing: %q (run error %v)", b, err)
	}
}

func keeperTestKey(t *testing.T) (string, string) {
	t.Helper()
	key, err := crypto.GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "pilot.key")
	if err := os.WriteFile(path, []byte("0x"+hex.EncodeToString(crypto.FromECDSA(key))), 0600); err != nil {
		t.Fatal(err)
	}
	return path, crypto.PubkeyToAddress(key.PublicKey).Hex()
}

func TestRunKeptReadsKeyBeforeStartingChild(t *testing.T) {
	keyPath, account := keeperTestKey(t)
	marker := filepath.Join(t.TempDir(), "started")
	cfg := PilotDefaults()
	cfg.KeyFile, cfg.Account = keyPath, account
	cfg.Directory = t.TempDir()
	cfg.RPC = "http://127.0.0.1:1"
	child := exec.Command(os.Args[0], "-test.run", "^TestKeeperChild$")
	child.Env = append(os.Environ(), "KEEPER_CHILD_MARKER="+marker)
	if err := RunKept(context.Background(), cfg, child); err == nil {
		t.Fatal("expected unavailable node error")
	}
	if _, err := os.Stat(marker); err != nil {
		t.Fatalf("child did not start after key read: %v", err)
	}
}

func TestRunKeptRejectsKeyBeforeStart(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "started")
	cfg := PilotDefaults()
	cfg.KeyFile = filepath.Join(t.TempDir(), "missing")
	cfg.Account = "0x0000000000000000000000000000000000000001"
	child := exec.Command(os.Args[0], "-test.run", "^TestKeeperChild$")
	child.Env = append(os.Environ(), "KEEPER_CHILD_MARKER="+marker)
	if err := RunKept(context.Background(), cfg, child); err == nil {
		t.Fatal("expected key error")
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("child started before key validation: %v", err)
	}
}
