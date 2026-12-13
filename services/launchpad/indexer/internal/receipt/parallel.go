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
