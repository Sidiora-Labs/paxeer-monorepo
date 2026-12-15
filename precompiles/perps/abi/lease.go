package abi

import (
	"bytes"
	_ "embed"
	"github.com/ethereum/go-ethereum/accounts/abi"
)

//go:embed lease.json
var leaseJSON []byte

func LeaseABI() (abi.ABI, error) { return abi.JSON(bytes.NewReader(leaseJSON)) }
