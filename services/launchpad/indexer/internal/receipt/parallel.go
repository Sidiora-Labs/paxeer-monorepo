package receipt

import "sync"

// parallelReads joins a small, fixed group of independent pinned reads. Each
// RPC still acquires its usual transport permit. Report errors in input order
// so the refusal does not depend on which endpoint answered first.
func parallelReads(reads ...func() error) error {
	var wg sync.WaitGroup
	errs := make([]error, len(reads))
	for i, read := range reads {
		wg.Go(func() { errs[i] = read() })
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

// parallelItems keeps large receipt sets bounded even before transport admission.
// Each worker owns its output slot. The earliest input error wins.
func parallelItems(count int, read func(int) error) error {
	if count == 1 {
		return read(0)
	}
	errs := make([]error, count)
	var wg sync.WaitGroup
	workers := min(count, 16)
	for start := range workers {
		wg.Go(func() {
			for i := start; i < count; i += workers {
				if err := read(i); err != nil {
					errs[i] = err
					return
				}
			}
		})
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}
