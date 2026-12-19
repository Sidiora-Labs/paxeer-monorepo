package main

import (
	"context"
	"errors"

	"github.com/urfave/cli/v3"
)

// The executor needs Unix process control and descriptor-relative file operations.
var serveCmd = cli.Command{
	Name:  "serve",
	Usage: "Run the node sidecar (requires Linux or macOS)",
	Action: func(context.Context, *cli.Command) error {
		return errors.New("serve requires a Unix node host")
	},
}
