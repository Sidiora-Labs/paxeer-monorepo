package abi

import (
	"bytes"
	_ "embed"

	"github.com/ethereum/go-ethereum/accounts/abi"
)

// pullJSON contains only the additions from IPerpsV2. Keep the V1 ABI frozen.
//
//go:embed pull.json
var pullJSON []byte

func V2() (abi.ABI, error) {
	base := bytes.TrimSpace(abiJSON)
	extra := bytes.TrimSpace(pullJSON)
	return abi.JSON(bytes.NewReader(bytes.Join([][]byte{base[:len(base)-1], extra[1 : len(extra)-1], bytes.TrimSpace(leaseJSON)[1:]}, []byte(","))))
}
