package abi

import (
	"bytes"
	_ "embed"
	"github.com/ethereum/go-ethereum/accounts/abi"
)

//go:embed lease.json
var leaseJSON []byte

func LeaseABI() (abi.ABI, error) { return abi.JSON(bytes.NewReader(leaseJSON)) }

// V2 combines the frozen V1 ABI and the additive lease interface.
func V2() (abi.ABI, error) {
	base, extra := bytes.TrimSpace(abiJSON), bytes.TrimSpace(leaseJSON)
	return abi.JSON(bytes.NewReader(bytes.Join([][]byte{base[:len(base)-1], extra[1:]}, []byte(","))))
}
