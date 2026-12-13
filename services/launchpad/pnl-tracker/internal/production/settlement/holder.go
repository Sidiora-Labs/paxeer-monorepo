// Package settlement defines the chain-125 settlement endpoints shared by
// receipt verification and indexed portfolio reads.
package settlement

import (
	"crypto/sha256"
	"encoding/hex"
)

const NativeExecution = "0x0000000000000000000000000000000000001017"

var Module = func() string {
	digest := sha256.Sum256([]byte("launchpad"))
	return "0x" + hex.EncodeToString(digest[:20])
}()
