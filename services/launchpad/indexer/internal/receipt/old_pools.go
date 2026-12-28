package receipt

import (
	_ "embed"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum/common"
)

// Registry positions 0..48 as reviewed on 2026-12-28. Never infer membership
// from a block height, registry size, or an RPC failure.
//
//go:embed old_pools_125.txt
var oldPoolManifest string

var oldPools = func() map[common.Address]common.Address {
	pools := make(map[common.Address]common.Address, 49)
	for i, line := range strings.Split(strings.TrimSpace(oldPoolManifest), "\n") {
		fields := strings.Fields(line)
		if len(fields) != 3 || fields[0] != strconv.Itoa(i) || !common.IsHexAddress(fields[1]) || !common.IsHexAddress(fields[2]) {
			panic(fmt.Sprintf("invalid old pool at position %d", i))
		}
		pool, token := common.HexToAddress(fields[1]), common.HexToAddress(fields[2])
		if pool == (common.Address{}) || token == (common.Address{}) || pool == token || pools[pool] != (common.Address{}) {
			panic("invalid old market")
		}
		pools[pool] = token
	}
	if len(pools) != 49 {
		panic("incomplete old pool manifest")
	}
	return pools
}()

// OldPoolCandidate is only a hint until the receipt authority checks epochs.
func OldPoolCandidate(m deployment.Manifest, pool common.Address) bool {
	_, ok := oldPools[pool]
	return ok && m.ChainID == 125 && strings.EqualFold(m.Roles["PoolRegistry"].Address, "0x1dC357d2B7B850332a91F06A9E66634F46fC4Ba7")
}

func (a *RPCQualification) oldPool(pool common.Address) bool {
	if a.privateFixture || !OldPoolCandidate(a.options.Manifest, pool) {
		return false
	}
	// Even an inactive epoch must retain its normal coverage/identity checks.
	for _, e := range a.options.Epochs {
		if e.Deployment.Address == pool {
			return false
		}
	}
	return true
}

type OmittedTrade struct {
	Height      uint64
	Transaction common.Hash
	Pool        common.Address
	LogIndex    uint
}

func (q *QualifiedReceipt) OmittedTrades() []OmittedTrade { return slices.Clone(q.omitted) }

// Keep all raw evidence and actor/attribution inputs. Only remove the trade's
// own logs from projection. A shared settlement address is never sufficient.
func oldTradeLogs(decoded []*decode.DecodedEnvelope, trades []OmittedTrade, m deployment.Manifest) map[uint]bool {
	pools := make(map[common.Address]bool)
	tokens := make(map[common.Address]bool)
	for _, trade := range trades {
		pools[trade.Pool] = true
		tokens[oldPools[trade.Pool]] = true
	}
	skip := make(map[uint]bool)
	usdl := common.HexToAddress(m.Roles[valueUSDL].Address)
	start := 0
	for i, e := range decoded {
		if e.Event == nil {
			continue
		}
		args := e.Event.Args
		address := func(key string) common.Address { s, _ := args[key].(string); return common.HexToAddress(s) }
		index := e.Raw.Order.Log
		switch e.EventName {
		case "Swap":
			if pools[address("poolId")] {
				skip[index] = true
				holder := address("poolId")
				if common.HexToAddress(e.Raw.Emitter) == decode.LaunchpadPrecompileAddress {
					holder = decode.LaunchpadModuleAddress
				}
				amount, side := args["amountOut"], "from"
				if args["isBuy"] == true {
					amount, side = args["amountIn"], "to"
				}
				// The settlement transfer precedes its swap. Consume only one leg
				// and never match across another swap in a routed transaction.
				for j := i - 1; j >= start; j-- {
					x := decoded[j]
					if x.Event != nil && x.EventName == "Transfer" && common.HexToAddress(x.Raw.Emitter) == usdl && x.Event.Args["value"] == amount && x.Event.Args[side] == strings.ToLower(holder.Hex()) {
						skip[x.Raw.Order.Log] = true
						break
					}
				}
			}
			start = i + 1
		case "Buy", "Sell", "FeeFlow", "FeeRecorded", "OpticalSurplusRecorded":
			if pools[address("pool")] {
				skip[index] = true
				if e.EventName == "FeeRecorded" && i > 0 {
					prev := decoded[i-1]
					if prev.Event != nil && prev.EmitterRole == "Treasury" && prev.EventName == "Deposited" && prev.Event.Args["from"] == e.Raw.Emitter && prev.Event.Args["amount"] == args["protocolCut"] && prev.Event.Args["token"] == strings.ToLower(usdl.Hex()) {
						skip[prev.Raw.Order.Log] = true
					}
				}
			}
		case "RouterTrade", "MultihopSwap":
			if pools[address("pool")] || tokens[address("tokenIn")] || tokens[address("tokenOut")] {
				skip[index] = true
			}
		case "PoolStateUpdated", "FeeDistributed":
			if pools[address("poolId")] {
				skip[index] = true
			}
		}
	}
	return skip
}
