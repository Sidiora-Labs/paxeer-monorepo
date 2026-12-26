package names

import "github.com/ethereum/go-ethereum/core/vm"

type outOfGas struct{}
type revert []byte

func check(ok bool, name string) {
	if !ok {
		e, found := contractABI.Errors[name]
		if !found {
			panic("unknown names error: " + name)
		}
		panic(revert(e.ID[:4]))
	}
}

// Only unwind our own failures. In particular, OCC aborts must reach the executor.
func (c *call) finish(ret *[]byte, left *uint64, err *error) {
	switch failure := recover().(type) {
	case nil:
		return
	case vm.AbortError:
		*ret, *left, *err = nil, c.gas, failure
	case outOfGas:
		*ret, *left, *err = nil, 0, vm.ErrOutOfGas
	case revert:
		*ret, *left, *err = failure, c.gas, vm.ErrExecutionReverted
	default:
		panic(failure)
	}
}
