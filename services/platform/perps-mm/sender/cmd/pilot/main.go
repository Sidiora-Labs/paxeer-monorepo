// Command pilot runs one dedicated BTC account or a keyless public simulation.
package main

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"syscall"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
	"github.com/ethereum/go-ethereum/common"
)

func setting(name, fallback string) string {
	if s := os.Getenv(name); s != "" {
		return s
	}
	return fallback
}
func validEndpoint(raw string) bool {
	endpoint, err := url.Parse(raw)
	return err == nil && endpoint.Host != "" && endpoint.User == nil && endpoint.RawQuery == "" && endpoint.Fragment == "" && (endpoint.Scheme == "https" || endpoint.Scheme == "http" && endpoint.Hostname() == "127.0.0.1")
}
func run(ctx context.Context) error {
	var err error
	cfg := sender.PilotDefaults()
	cfg.Directory = setting("MM_DATA", "data")
	cfg.RPC = setting("MM_RPC", "https://api9.mainnet-beta.paxeer.network")
	cfg.SendRPC = os.Getenv("MM_SEND_RPC")
	if !validEndpoint(cfg.RPC) || cfg.SendRPC != "" && !validEndpoint(cfg.SendRPC) {
		return errors.New("invalid RPC endpoint")
	}
	cfg.MaxOpen, err = strconv.Atoi(setting("MM_MAX_OPEN", strconv.Itoa(cfg.MaxOpen)))
	if err != nil || cfg.MaxOpen < 1 || cfg.MaxOpen > 3 {
		return errors.New("MM_MAX_OPEN must be 1, 2 or 3")
	}
	if os.Getenv("PILOT_KEY") != "" {
		return errors.New("unexpected key in environment")
	}
	if err = os.MkdirAll(cfg.Directory, 0700); err != nil {
		return err
	}
	markets := setting("MARKETS", "BTC")
	switch setting("MODE", "dry") {
	case "watch":
		cfg.Account = os.Getenv("PILOT_ACCOUNT")
		if markets != "BTC" || os.Getenv("PILOT_KEY_FILE") != "" || setting("CAPITAL_USDL", "20000") != "20000" {
			return errors.New("watch needs BTC, 20000 and no key")
		}
		return sender.RunWatch(ctx, cfg)
	case "dry":
		if os.Getenv("PILOT_KEY_FILE") != "" {
			return errors.New("dry forbids keys")
		}
		n := 1
		if markets == "BTC,ETH,SOL" {
			n = 3
		} else if markets != "BTC" {
			return errors.New("invalid markets")
		}
		cfg.CapitalUSD, err = strconv.ParseInt(setting("CAPITAL_USDL", "20000"), 10, 64)
		if err != nil || cfg.CapitalUSD <= 0 {
			return errors.New("invalid capital")
		}
		return sender.RunDry(ctx, cfg, n)
	case "live", "setup":
		cfg.Account = os.Getenv("PILOT_ACCOUNT")
		cfg.KeyFile = os.Getenv("PILOT_KEY_FILE")
		if markets != "BTC" || setting("CAPITAL_USDL", "20000") != "20000" || os.Getenv("OWNER_APPROVED") != "BTC_PILOT_20000" || cfg.KeyFile == "" || !common.IsHexAddress(cfg.Account) || common.HexToAddress(cfg.Account) == (common.Address{}) || common.HexToAddress(cfg.Account) == common.HexToAddress("0x42d59d050510fb089a3e91b9fe47f369694113b3") {
			return errors.New("live needs dedicated BTC account, key and approval")
		}
		if os.Getenv("MM_RPC") == "" {
			return errors.New("explicit signing RPC required")
		}
		if os.Getenv("MODE") == "setup" {
			_, err = sender.RunPilot(ctx, cfg, "setup")
			return err
		}
		cfg.EnrollNonce, err = strconv.ParseUint(os.Getenv("ENROLL_NONCE"), 10, 64)
		if err != nil {
			return errors.New("need independently verified enrollment nonce")
		}
		cfg.GasTokenUSD, err = strconv.ParseInt(setting("GAS_TOKEN_USD", "1"), 10, 64)
		if err != nil || cfg.GasTokenUSD <= 0 {
			return errors.New("invalid gas conversion")
		}
		if os.Getenv("PILOT_KEEPER_CHILD") == "1" {
			_, err = sender.RunPilot(ctx, cfg, "serve")
			return err
		}
		child := exec.Command(os.Args[0], os.Args[1:]...)
		child.Env = append(os.Environ(), "PILOT_KEEPER_CHILD=1")
		return sender.RunKept(ctx, cfg, child)
	default:
		return errors.New("invalid mode")
	}
}
func execute() int {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if path := os.Getenv("PILOT_KEY_FILE"); strings.HasPrefix(path, "/dev/shm/pilot.") && !strings.Contains(path[len("/dev/shm/"):], "/") {
		defer os.Remove(path)
	}
	if err := run(ctx); err != nil {
		fmt.Fprintln(os.Stderr, "pilot stopped", err)
		var status interface{ ExitCode() int }
		if errors.As(err, &status) && status.ExitCode() >= 0 {
			return status.ExitCode()
		}
		return 1
	}
	return 0
}
func main() { os.Exit(execute()) }
