package buildinfo

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// TestLinkerFlagSetsCommit builds a program with the same -X flag the service
// image uses and checks the value reaches CommitOrUnknown.
func TestLinkerFlagSetsCommit(t *testing.T) {
	if testing.Short() {
		t.Skip("builds a program")
	}
	const sha = "0123456789abcdef0123456789abcdef01234567"
	for _, tc := range []struct{ name, flag, want string }{
		{"set", "-X " + CommitSymbol + "=" + sha, sha},
		{"empty", "-X " + CommitSymbol + "=", Unknown},
		{"absent", "", Unknown},
	} {
		t.Run(tc.name, func(t *testing.T) {
			bin := filepath.Join(t.TempDir(), "printcommit")
			cmd := exec.Command(filepath.Join(runtime.GOROOT(), "bin", "go"), "build", "-trimpath", "-ldflags", tc.flag, "-o", bin, "./testdata/printcommit")
			cmd.Env = append(os.Environ(), "CGO_ENABLED=0", "GOFLAGS=-mod=readonly")
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Fatalf("go build: %v\n%s", err, out)
			}
			out, err := exec.Command(bin).Output()
			if err != nil {
				t.Fatalf("run: %v", err)
			}
			if got := strings.TrimSpace(string(out)); got != tc.want {
				t.Fatalf("commit = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestCommitOrUnknown(t *testing.T) {
	previous := Commit
	t.Cleanup(func() { Commit = previous })
	for value, want := range map[string]string{
		"":                      Unknown,
		"   ":                   Unknown,
		"abc":                   Unknown,
		"unknown":               Unknown,
		strings.Repeat("a", 39): Unknown,
		strings.Repeat("a", 41): Unknown,
		strings.Repeat("A", 40): Unknown,
		strings.Repeat("g", 40): Unknown,
		"0123456789abcdef0123456789abcdef01234567": "0123456789abcdef0123456789abcdef01234567",
	} {
		Commit = value
		if got := CommitOrUnknown(); got != want {
			t.Errorf("CommitOrUnknown() with %q = %q, want %q", value, got, want)
		}
	}
}
