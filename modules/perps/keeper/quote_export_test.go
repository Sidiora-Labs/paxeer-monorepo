package keeper

import "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"

// QuoteTestEVM lets external tests instrument the actual transient receipt store.
func QuoteTestEVM(k *Keeper, replacement types.EVMKeeper) types.EVMKeeper {
	prev := k.evm
	if replacement != nil {
		k.evm = replacement
	}
	return prev
}
