package network

import (
	"context"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/gofrs/flock"
	"github.com/stretchr/testify/require"
)

func zeroValidatorNetwork(t *testing.T) *Network {
	t.Helper()
	cfg := DefaultConfig(t)
	cfg.NumValidators = 0
	return New(t, cfg)
}

func TestNetworkCleanupTwice(t *testing.T) {
	n := zeroValidatorNetwork(t)
	n.Cleanup()
	n.Cleanup()
	require.NoDirExists(t, n.BaseDir)
	require.False(t, n.fileLock.Locked())
	require.True(t, lock.TryLock())
	lock.Unlock()
}

func TestNetworkCleanupConcurrent(t *testing.T) {
	n := zeroValidatorNetwork(t)
	started, release := make(chan struct{}), make(chan struct{})
	n.Validators = []*Validator{{cancelFn: func() {
		close(started) // a second call would panic
		<-release
	}}}
	first, second := make(chan struct{}), make(chan struct{})
	go func() {
		n.Cleanup()
		close(first)
	}()
	<-started
	go func() {
		n.Cleanup()
		close(second)
	}()
	select {
	case <-second:
		t.Error("second Cleanup returned during validator shutdown")
	case <-time.After(100 * time.Millisecond):
	}
	close(release)
	<-first
	<-second
	require.NoDirExists(t, n.BaseDir)
}

func TestNetworkSignalAfterCleanup(t *testing.T) {
	if os.Getenv("NETWORK_SIGNAL_CHILD") == "after" {
		n := zeroValidatorNetwork(t)
		n.Cleanup()
		// Another component now owns the signal, just as in the load test.
		next := make(chan os.Signal, 1)
		signal.Notify(next, syscall.SIGINT, syscall.SIGTERM)
		defer signal.Stop(next)
		for _, sig := range []syscall.Signal{syscall.SIGINT, syscall.SIGTERM} {
			require.NoError(t, syscall.Kill(os.Getpid(), sig))
			require.Equal(t, sig, <-next)
		}
		// Allow a stale listener woken by the same delivery to run.
		time.Sleep(100 * time.Millisecond)
		return
	}
	out, err := runSignalChild(t, "after", t.TempDir())
	require.NoError(t, err, "%s", out)
}

func TestNetworkSignalBeforeCleanup(t *testing.T) {
	for _, sig := range []syscall.Signal{syscall.SIGINT, syscall.SIGTERM} {
		if os.Getenv("NETWORK_SIGNAL_CHILD") == sig.String() {
			zeroValidatorNetwork(t)
			require.NoError(t, syscall.Kill(os.Getpid(), sig))
			select {} // the trap must clean up and exit
		}
		dir := t.TempDir()
		out, err := runSignalChild(t, sig.String(), dir)
		var exit *exec.ExitError
		require.ErrorAs(t, err, &exit, "%s", out)
		require.Equal(t, 128+int(sig), exit.ExitCode(), "%s", out)
		// Inspect the child's unlock before exit, since process death alone
		// would also release the OS lock.
		require.Equal(t, 1, strings.Count(out, "released test network lock"), "%s", out)
		path := filepath.Join(dir, filepath.Base(lockPath))
		require.FileExists(t, path)
		probe := flock.New(path)
		ok, err := probe.TryLock()
		require.NoError(t, err)
		require.True(t, ok)
		require.NoError(t, probe.Unlock())
	}
}

func runSignalChild(t *testing.T, mode, dir string) (string, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^"+t.Name()+"$", "-test.v")
	cmd.Env = append(os.Environ(), "NETWORK_SIGNAL_CHILD="+mode, "TMPDIR="+dir)
	out, err := cmd.CombinedOutput()
	require.NoError(t, ctx.Err(), "%s", out)
	return string(out), err
}
