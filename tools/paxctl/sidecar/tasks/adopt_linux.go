package tasks

import "golang.org/x/sys/unix"

// Keep the directory pinned and never overwrite a destination created concurrently.
func adoptSnapshot(parent int, stage, name string, exchange bool) error {
	if exchange {
		return unix.Renameat2(parent, stage, parent, name, unix.RENAME_EXCHANGE)
	}
	return unix.Renameat2(parent, stage, parent, name, unix.RENAME_NOREPLACE)
}
