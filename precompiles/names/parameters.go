package names

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math/big"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

type Parameters struct {
	Governance  Address    `json:"governance"`
	Emergency   Address    `json:"emergencyCouncil"`
	Treasury    Address    `json:"treasury"`
	Grace       uint64     `json:"gracePeriod"`
	MinAge      uint64     `json:"minCommitmentAge"`
	MaxAge      uint64     `json:"maxCommitmentAge"`
	MinDuration uint64     `json:"minRegistrationDuration"`
	MaxDuration uint64     `json:"maxRegistrationDuration"`
	Prices      []*big.Int `json:"yearlyPrices"`
	Reserved    []string   `json:"reserved"`
}

func Defaults() Parameters {
	authority := common.HexToAddress("0x12598F221f1e645322C7665537D4Ab130281f51d")
	return Parameters{
		Governance: authority, Emergency: authority, Treasury: authority,
		Grace: 90 * 86400, MinAge: 60, MaxAge: 86400, MinDuration: 28 * 86400, MaxDuration: 1826 * 86400,
		Prices: []*big.Int{new(big.Int).Mul(big.NewInt(50), big.NewInt(1e18)), big.NewInt(5e18), new(big.Int)},
		Reserved: []string{
			"admin", "airdrop", "api", "bridge", "developers", "docs", "evoswap", "exchange", "explorer", "faucet",
			"foundation", "governance", "help", "hyperpax", "hyperpaxeer", "incipio", "launchpad", "layerx",
			"moderator", "names", "node", "official", "ops", "pax", "paxeer", "paxeerxtrades", "paxport", "paxscan",
			"paxspot", "perps", "registry", "rewards", "root", "rpc", "security", "sidiora", "sidioralabs", "staff",
			"support", "swap", "system", "team", "tixscan", "treasury", "usdl", "validator", "wallet", "xtrades",
		},
	}
}

func validAuthority(a Address) bool { return a != Contract && a != (Address{}) }
func ParseParameters(raw json.RawMessage) (Parameters, error) {
	var p Parameters
	if !json.Valid(raw) {
		return p, fmt.Errorf("malformed names parameters")
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&p); err != nil {
		return p, err
	}
	if !validAuthority(p.Governance) || !validAuthority(p.Emergency) || !validAuthority(p.Treasury) ||
		p.Grace == 0 || p.MinAge == 0 || p.MaxAge <= p.MinAge || p.MinDuration == 0 || p.MaxDuration < p.MinDuration || len(p.Prices) != 3 || p.Reserved == nil {
		return p, fmt.Errorf("invalid names configuration")
	}
	for _, v := range p.Prices {
		if v == nil || v.Sign() < 0 || v.BitLen() > 256 {
			return p, fmt.Errorf("invalid price")
		}
	}
	seen := make(map[string]bool)
	for _, label := range p.Reserved {
		if !validLabel(label) || seen[label] {
			return p, fmt.Errorf("invalid reserved label %q", label)
		}
		seen[label] = true
	}
	return p, nil
}

func (p Parameters) Write(set func(Hash, Hash)) {
	for _, root := range []Hash{{}, PaxNode, ReverseNode, AddrReverseNode} {
		set(Slot("node.owner", root), addressWord(Contract))
	}
	set(Slot("controller.enabled", addressWord(Contract)), word(1))
	set(Slot("param.governance"), addressWord(p.Governance))
	set(Slot("param.emergency"), addressWord(p.Emergency))
	set(Slot("param.treasury"), addressWord(p.Treasury))
	set(Slot("param.grace"), word(p.Grace))
	set(Slot("param.minCommitmentAge"), word(p.MinAge))
	set(Slot("param.maxCommitmentAge"), word(p.MaxAge))
	set(Slot("param.minDuration"), word(p.MinDuration))
	set(Slot("param.maxDuration"), word(p.MaxDuration))
	for i, v := range p.Prices {
		set(Slot("param.price", word(uint64(i+3))), common.BigToHash(v))
	}
	for _, label := range p.Reserved {
		set(Slot("param.reserved", crypto.Keccak256Hash([]byte(label))), word(1))
	}
}
