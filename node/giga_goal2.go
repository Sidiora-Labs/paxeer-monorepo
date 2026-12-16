package app

import (
	gigaprecompiles "github.com/Sidiora-Labs/Paxeer-X-Network/engine/executor/precompiles"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pmmmath"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/vm"
)

// Construct on use so initialization order cannot omit the historical set.
func goal2FailFastSet() map[common.Address]vm.PrecompiledContract {
	set := make(map[common.Address]vm.PrecompiledContract, len(gigaV6120FailFast)+1)
	for address, contract := range gigaV6120FailFast {
		set[address] = contract
	}
	set[common.HexToAddress(pmmmath.PmmMathAddress)] = gigaprecompiles.FailFastSingleton
	return set
}
