package httpapi

import (
	"errors"
	"math/big"

	"github.com/ethereum/go-ethereum/common"
)

// metadataInitCode runs as a creation eth_call. Word zero is selector scratch.
// Append [success * returndata size, returndata] at MSIZE for each getter.
// A failed call always has zero length and is rejected, even for ABI-shaped
// revert data. The EVM limits creation output to 24 KiB.
func metadataInitCode(token common.Address) []byte {
	var code []byte
	for _, selector := range erc20MetadataSelectors {
		code = append(code, 0x63) // PUSH4
		code = append(code, common.FromHex(selector)...)
		code = append(code, 0x60, 0, 0x52)                             // MSTORE(0, selector)
		code = append(code, 0x60, 0, 0x60, 0, 0x60, 4, 0x60, 28, 0x73) // no output buffer, input [28,32), PUSH20
		code = append(code, token[:]...)
		code = append(code, 0x5a, 0xfa)                // GAS, STATICCALL
		code = append(code, 0x3d, 0x02, 0x59, 0x52)    // RETURNDATASIZE, MUL, MSIZE, MSTORE
		code = append(code, 0x3d, 0x60, 0, 0x59, 0x3e) // RETURNDATACOPY(MSIZE, 0, size)
	}
	return append(code, 0x60, 32, 0x59, 0x03, 0x60, 32, 0xf3) // RETURN(32, MSIZE - 32)
}

func metadataValues(raw []byte) ([4][]byte, error) {
	var values [4][]byte
	invalid := errors.New("invalid aggregate token metadata")
	for i := range values {
		if len(raw) < 32 {
			return values, invalid
		}
		size := new(big.Int).SetBytes(raw[:32])
		raw = raw[32:]
		if !size.IsUint64() || size.Uint64() == 0 || size.Uint64()%32 != 0 || size.Uint64() > uint64(len(raw)) {
			return values, invalid
		}
		n := size.Uint64()
		values[i], raw = raw[:n:n], raw[n:]
	}
	if len(raw) != 0 || len(values[2]) != 32 || len(values[3]) != 32 {
		return values, invalid
	}
	return values, nil
}
