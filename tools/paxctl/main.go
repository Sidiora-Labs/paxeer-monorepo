package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/urfave/cli/v3"

	"github.com/Sidiora-Labs/paxeer-monorepo/tools/paxctl/seinetwork"
	"github.com/Sidiora-Labs/paxeer-monorepo/tools/paxctl/seinode"
	"github.com/Sidiora-Labs/paxeer-monorepo/tools/paxctl/task"
	"github.com/Sidiora-Labs/paxeer-monorepo/tools/paxctl/workflow"
)

//go:embed version.json
var manifest []byte

func releaseVersion() string {
	var release struct{ Version string }
	if err := json.Unmarshal(manifest, &release); err != nil || release.Version == "" {
		panic("invalid embedded version.json")
	}
	return release.Version
}

var chainIDCmd = cli.Command{
	Name:      "chain-id",
	Usage:     "Read the EVM chain ID without a local node or cluster",
	ArgsUsage: "URL",
	Action: func(ctx context.Context, cmd *cli.Command) error {
		if cmd.NArg() != 1 {
			return fmt.Errorf("usage: paxctl chain-id URL")
		}
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		client, err := ethclient.DialContext(ctx, cmd.Args().First())
		if err != nil {
			return err
		}
		defer client.Close()
		id, err := client.ChainID(ctx)
		if err != nil {
			return fmt.Errorf("eth_chainId: %w", err)
		}
		_, err = fmt.Fprintln(cmd.Writer, id)
		return err
	},
}

var (
	destinations = struct {
		home      string
		outputter struct {
			output  string
			inPlace bool
		}
		config struct {
			patch struct {
				file string
			}
			target string
		}
		genesis struct {
			patch struct {
				file string
			}
		}
		patch struct {
			file   string
			target string
		}
		await struct {
			timeout   time.Duration
			validator struct {
				address string
			}
		}
	}{}

	seictlCmd = cli.Command{
		Name:    "paxctl",
		Usage:   "Manage Paxeer nodes and inspect network state",
		Version: releaseVersion(),
		Commands: []*cli.Command{
			&chainIDCmd,
			&configCmd,
			&genesisCmd,
			&patchCmd,
			&awaitCmd,
			&serveCmd,
			&reportCmd,
			&seinetwork.Cmd,
			&seinode.Cmd,
			&workflow.Cmd,
			&task.Cmd,
		},
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:        "home",
				Sources:     cli.EnvVars("SEI_HOME"),
				Destination: &destinations.home,
				TakesFile:   true,
				Config: cli.StringConfig{
					TrimSpace: true,
				},
				Action: func(ctx context.Context, command *cli.Command, s string) error {
					return command.Set("home", filepath.Clean(s))
				},
			},
		},
	}
)

func main() {
	err := seictlCmd.Run(context.Background(), os.Args)
	if err == nil {
		return
	}
	// Cluster-facing verbs return cli.ExitCoder so their JSON envelope's
	// exit code reaches the OS. Other verbs return plain errors that
	// log.Fatal renders as exit 1 — preserved for backwards compat.
	if coder, ok := err.(cli.ExitCoder); ok {
		os.Exit(coder.ExitCode())
	}
	log.Fatal(err)
}
