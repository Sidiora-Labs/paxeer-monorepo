package cosmovisor

import "golang.org/x/sys/unix"

// A manual installation can appear while the download is in flight.
func publishUpgrade(stage, dest string) error {
	return unix.Renameat2(unix.AT_FDCWD, stage, unix.AT_FDCWD, dest, unix.RENAME_NOREPLACE)
}
