package app

import (
	"bufio"
	"bytes"
	"encoding/json"
	"log/slog"
	"os"
	"syscall"
	"testing"
)

// TestDefaultLoggerIsServiceLogger builds the logger the way Run does and
// shows that a record written through slog.Default() reaches stdout as JSON
// carrying the service name and its level.
func TestDefaultLoggerIsServiceLogger(t *testing.T) {
	previous := slog.Default()
	t.Cleanup(func() { slog.SetDefault(previous) })

	output, err := os.CreateTemp(t.TempDir(), "stdout-")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = output.Close() }()
	stdoutFD := int(os.Stdout.Fd())
	savedFD, err := syscall.Dup(stdoutFD)
	if err != nil {
		t.Fatal(err)
	}
	if err := syscall.Dup2(int(output.Fd()), stdoutFD); err != nil {
		_ = syscall.Close(savedFD)
		t.Fatal(err)
	}
	restored := false
	restore := func() {
		if restored {
			return
		}
		restored = true
		if err := syscall.Dup2(savedFD, stdoutFD); err != nil {
			t.Error(err)
		}
		_ = syscall.Close(savedFD)
	}
	defer restore()

	logger := newServiceLogger("warn")
	if logger == nil {
		t.Fatal("service logger is nil")
	}
	const message = "default logger probe"
	slog.Default().Info(message+" below level", slog.String("probe", "info"))
	slog.Default().Warn(message, slog.String("probe", "warn"))
	restore()

	raw, err := os.ReadFile(output.Name())
	if err != nil {
		t.Fatal(err)
	}
	var found map[string]any
	scanner := bufio.NewScanner(bytes.NewReader(raw))
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if !bytes.Contains(line, []byte(message)) {
			continue
		}
		var record map[string]any
		if err := json.Unmarshal(line, &record); err != nil {
			t.Fatalf("default logger record is not JSON: %v (%s)", err, line)
		}
		if record["msg"] == message+" below level" {
			t.Fatalf("default logger ignored the service level: %s", line)
		}
		if record["msg"] == message {
			found = record
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if found == nil {
		t.Fatalf("no slog.Default() record on stdout: %q", raw)
	}
	if found["level"] != "warn" {
		t.Errorf("level = %v, want warn", found["level"])
	}
	if found["service"] != "core-api" {
		t.Errorf("service = %v, want core-api", found["service"])
	}
	if found["probe"] != "warn" {
		t.Errorf("probe = %v, want warn", found["probe"])
	}
}
