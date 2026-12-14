package receipt

import (
	"encoding/hex"
	"math/big"
	"strconv"
	"strings"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

const nativeBuySwap = "native-buy-swap"

func hasNativeBuyEvidence(f accounting.FillV1) bool {
	refs := f.Execution.Evidence
	if f.Side != valueBuy || common.HexToAddress(f.ActualEmitter) != decode.LaunchpadPrecompileAddress ||
		len(refs) != 3 || refs[0].Kind != nativeBuySwap || refs[1].Kind != "input-transfer" || refs[2].Kind != "fee-recorded" {
		return false
	}
	for _, ref := range refs {
		if ref.LogIndex == nil || ref.ArtifactID != f.Position.TransactionHash || ref.ArtifactSHA256 != f.Provenance.ReceiptSHA256 {
			return false
		}
	}
	return *refs[0].LogIndex == f.Position.LogIndex
}

// The pinned receipt must contain just one economic fill. Match the native
// custody leg and FeeRecorded independently of the block's fee schedule.
func (a *RPCQualification) nativeBuyPolicy(b Bundle, env *decode.DecodedEnvelope, swap *types.Log) (accounting.ExecutionPolicy, bool) {
	var none accounting.ExecutionPolicy
	roles := a.options.Manifest.Roles
	native := roles[deployment.LaunchpadPrecompileRole]
	if native.Kind != valuePrecompile || native.Address != deployment.LaunchpadPrecompileAddress ||
		!qualifiedSwapFamily(env, swap) || swap.Address != decode.LaunchpadPrecompileAddress ||
		len(swap.Topics) != 3 || env.Event.Args["isBuy"] != true {
		return none, false
	}
	usdl := common.HexToAddress(roles[valueUSDL].Address)
	accumulator := common.HexToAddress(roles["FeeAccumulator"].Address)
	input, _ := env.Event.Args["amountIn"].(string)
	fee, _ := env.Event.Args["fee"].(string)
	paid, pe := accounting.Uint(input)
	cost, fe := accounting.Uint(fee)
	if pe != nil || fe != nil || paid.Cmp(cost) <= 0 {
		return none, false
	}
	transferID := crypto.Keccak256Hash([]byte("Transfer(address,address,uint256)"))
	feeID := crypto.Keccak256Hash([]byte("FeeRecorded(address,uint256,uint256,uint256)"))
	var transfer, recorded *types.Log
	for _, l := range b.Receipt.Logs {
		if len(l.Topics) < 2 {
			continue
		}
		switch {
		case l.Address == usdl && l.Topics[0] == transferID && l.Topics[1] == swap.Topics[2]:
			if transfer != nil || len(l.Topics) != 3 || l.Topics[2] != common.BytesToHash(decode.LaunchpadModuleAddress.Bytes()) || len(l.Data) != 32 || new(big.Int).SetBytes(l.Data).Cmp(paid) != 0 {
				return none, false
			}
			transfer = l
		case l.Address == accumulator && l.Topics[0] == feeID && l.Topics[1] == swap.Topics[1]:
			if recorded != nil || len(l.Topics) != 2 || len(l.Data) != 96 || new(big.Int).SetBytes(l.Data[:32]).Cmp(cost) != 0 {
				return none, false
			}
			recorded = l
		}
	}
	if transfer == nil || recorded == nil {
		return none, false
	}
	hash, err := digest(b.Receipt)
	if err != nil {
		return none, false
	}
	receipt := hex.EncodeToString(hash[:])
	tx := strings.ToLower(b.Transaction.Hash().Hex())
	ref := func(kind string, l *types.Log) accounting.EvidenceRef {
		index := strconv.FormatUint(uint64(l.Index), 10)
		return accounting.EvidenceRef{Kind: kind, ArtifactID: tx, ArtifactSHA256: receipt, LogIndex: &index}
	}
	// The manifest binds the execution roles. Parent and ordered block position
	// identify the pre-state. No fee rate or optical configuration is inferred.
	config := accounting.Digest(a.manifestHash)
	pre := accounting.Digest(accounting.HashTuple("native-buy-position-v1", b.Header.ParentHash.Hex(), bundleBlockHash(b).Hex(), strconv.FormatUint(uint64(b.Receipt.TransactionIndex), 10)))
	replay := accounting.Digest(accounting.HashTuple("native-buy-receipt-v1", string(config), string(pre), tx, receipt))
	return accounting.ExecutionPolicy{
		Quality:                   "qualified_execution",
		ConfigDigest:              &config,
		PreTransactionStateDigest: &pre,
		ReplayEvidenceDigest:      &replay,
		Evidence: []accounting.EvidenceRef{
			ref(nativeBuySwap, swap),
			ref("input-transfer", transfer),
			ref("fee-recorded", recorded),
		},
	}, true
}
