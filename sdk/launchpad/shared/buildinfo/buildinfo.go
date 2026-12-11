// Package buildinfo reports which source commit a binary was built from.
//
// The image build sets Commit at link time:
//
//	go build -ldflags "-X github.com/Sidiora-Technologies/KindleLaunch/shared/buildinfo.Commit=<40 hex>"
//
// A binary built without it, or with a malformed value, reports "unknown".
package buildinfo

import (
	"encoding/json"
	"net/http"
)

// CommitSymbol is the linker symbol the image build sets with -X.
const CommitSymbol = "github.com/Sidiora-Technologies/KindleLaunch/shared/buildinfo.Commit"

// Unknown is reported when no valid commit was linked into the binary.
const Unknown = "unknown"

// Commit is the full lowercase hexadecimal commit hash set at link time.
// Read it through CommitOrUnknown.
var Commit string

// CommitOrUnknown returns the linked commit when it is exactly 40 lowercase
// hexadecimal characters, and Unknown otherwise; it never returns "".
func CommitOrUnknown() string {
	if !validCommit(Commit) {
		return Unknown
	}
	return Commit
}

func validCommit(s string) bool {
	if len(s) != 40 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

// Handler answers with {"commit": "..."}; the shared router mounts it at
// GET /health/build.
func Handler(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"commit": CommitOrUnknown()})
}
