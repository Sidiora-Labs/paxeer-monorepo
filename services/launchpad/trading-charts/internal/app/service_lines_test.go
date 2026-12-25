package app

import (
	"bytes"
	"errors"
	stdlog "log"
	"log/slog"
	"os"
	"os/exec"
	"strings"
	"testing"

	sharedlog "github.com/Sidiora-Technologies/KindleLaunch/shared/log"
)

func TestServiceLinesHoldNoNodeAddress(t *testing.T) {
	address := "http://service-candle-node.example:8545/candle-service-secret?token=hidden"
	sharedlog.RegisterNodeURLs(address)
	if os.Getenv("SERVICE_LOG_CHILD") == "1" {
		stdlog.SetOutput(sharedlog.NewRedactingWriter(os.Stdout))
		stdlog.Fatal("main failure: ", address)
	}
	var lines bytes.Buffer
	logger := sharedlog.NewTo(&lines, "candles", "info")
	previous := slog.Default()
	slog.SetDefault(logger)
	defer slog.SetDefault(previous)

	logger.Error("shared logger", "err", errors.New(address))
	slog.Warn("package logger", "err", errors.New(address))
	previousOutput := stdlog.Writer()
	stdlog.SetOutput(sharedlog.NewRedactingWriter(&lines))
	defer stdlog.SetOutput(previousOutput)
	stdlog.Print("main failure: ", address)
	logger.Error("malformed configuration", "err", errors.New(`parse "`+address+`": missing protocol scheme`))

	child := exec.Command(os.Args[0], "-test.run=TestServiceLinesHoldNoNodeAddress")
	child.Env = append(os.Environ(), "SERVICE_LOG_CHILD=1")
	childOutput, childErr := child.CombinedOutput()
	if childErr == nil {
		t.Fatal("fatal child unexpectedly succeeded")
	}

	line := lines.String() + string(childOutput)
	for _, secret := range []string{"service-candle-node.example", "candle-service-secret", "token=hidden"} {
		if strings.Contains(line, secret) {
			t.Fatalf("service line contains node detail %q: %s", secret, line)
		}
	}
}
