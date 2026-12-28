//go:build !linux

package cosmovisor

import (
	"os"
	"path/filepath"
)

// Reserve the name exclusively on systems without Linux's RENAME_NOREPLACE.
// Only remove empty directories we created if publication fails.
func publishUpgrade(stage, dest string) error {
	if err := os.Mkdir(dest, 0755); err != nil {
		return err
	}
	if err := os.Rename(filepath.Join(stage, "bin"), filepath.Join(dest, "bin")); err != nil {
		os.Remove(dest)
		return err
	}
	return nil
}
