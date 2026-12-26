package names

import (
	"encoding/binary"
	"math/big"

	"github.com/ethereum/go-ethereum/common"
)

func (c *call) result(m method, values ...any) []byte { return pack(m.Outputs, values...) }
func (c *call) read(m method, a args) []byte {
	if m.RawName == "text" && len(a.str(1)) > 128 {
		return c.result(m, "")
	}
	if len(a) > 0 && (m.role == registry && m.RawName != "isApprovedForAll" || m.role == resolver && m.RawName != "frozen") && !c.alive(a.hash(0), false) {
		switch m.RawName {
		case "addr", "owner", "resolver":
			return c.result(m, Address{})
		case "ttl":
			return c.result(m, uint64(0))
		case "contenthash":
			return c.result(m, []byte{})
		case "name", "text":
			return c.result(m, "")
		}
	}
	switch m.RawName {
	case "owner":
		return c.result(m, c.addr("node.owner", a.hash(0)))
	case "resolver":
		if len(a) == 0 {
			return c.result(m, Contract)
		}
		return c.result(m, c.addr("node.resolver", a.hash(0)))
	case "ttl":
		return c.result(m, c.num("node.ttl", a.hash(0)).Uint64())
	case "isApprovedForAll":
		return c.result(m, c.has("token.operator", addressWord(a.addr(0)), addressWord(a.addr(1))))
	case "available":
		if s, ok := a[0].(string); ok {
			return c.result(m, c.available(s))
		}
		return c.result(m, c.availableID(a.num(0)))
	case "expiries", "nameExpires":
		return c.result(m, c.num("token.expiry", common.BigToHash(a.num(0))))
	case "ownerOf":
		return c.result(m, c.ownerToken(a.num(0)))
	case "balanceOf":
		check(a.addr(0) != (Address{}), "InvalidRecipient")
		return c.result(m, c.num("token.balance", addressWord(a.addr(0))))
	case "getApproved":
		c.ownerToken(a.num(0))
		return c.result(m, c.addr("token.approved", common.BigToHash(a.num(0))))
	case "controllers":
		return c.result(m, a.addr(0) == Contract || c.has("controller.enabled", addressWord(a.addr(0))))
	case "governance":
		return c.result(m, c.addr("param.governance"))
	case "emergencyCouncil":
		return c.result(m, c.addr("param.emergency"))
	case "treasury":
		return c.result(m, c.addr("param.treasury"))
	case "minCommitmentAge":
		return c.result(m, c.num("param.minCommitmentAge"))
	case "maxCommitmentAge":
		return c.result(m, c.num("param.maxCommitmentAge"))
	case "yearlyPrices":
		return c.result(m, c.num("param.price", word(uint64(a[0].(uint8)))))
	case "commitments":
		return c.result(m, c.num("commitment.time", a.hash(0)))
	case "reserved":
		return c.result(m, c.has("param.reserved", a.hash(0)))
	case "minRegistrationDuration":
		return c.result(m, c.num("param.minDuration"))
	case "maxRegistrationDuration":
		return c.result(m, c.num("param.maxDuration"))
	case "pendingGovernance":
		return c.result(m, c.addr("param.pendingGovernance"))
	case "paused":
		return c.result(m, c.has("param.paused"))
	case "isRecordsApprovedForAll":
		return c.result(m, c.has("records.operator", addressWord(a.addr(0)), addressWord(a.addr(1))))
	case "addr":
		return c.result(m, c.addr("rec.addr", a.hash(0), c.version(a.hash(0))))
	case "name":
		if len(a) == 0 {
			return c.result(m, "Pax Names")
		}
		return c.result(m, c.readString(c.slot("rec.name", a.hash(0), c.version(a.hash(0)))))
	case "text":
		return c.result(m, c.readString(c.slot("rec.text", a.hash(0), c.version(a.hash(0)), c.hash([]byte(a.str(1))))))
	case "contenthash":
		h := c.load(c.digest(a.hash(0)))
		if h == (Hash{}) {
			return c.result(m, []byte{})
		}
		return c.result(m, append([]byte{0x70, 0x61, 0x78, 0x31}, h[:]...))
	case "frozen":
		return c.result(m, c.has("resolver.frozen", a.hash(0)))
	case "symbol":
		return c.result(m, "PAX")
	case "baseNode", "PAX_NODE":
		return c.result(m, PaxNode)
	case "GRACE_PERIOD":
		return c.result(m, c.num("param.grace"))
	case "MANIFEST_DIGEST_SLOT":
		return c.result(m, new(big.Int))
	case "ADDR_REVERSE_NODE":
		return c.result(m, AddrReverseNode)
	case "registry", "registrar", "registrarController", "reverseRegistrar", "defaultResolver", "controller":
		return c.result(m, Contract)
	case "supportsInterface":
		i := a[0].([4]byte)
		switch binary.BigEndian.Uint32(i[:]) {
		case 0x01ffc9a7, 0x80ac58cd, 0x3b3b57de, 0x691f3431, 0x59d1d43c, 0xbc1c58d1:
			return c.result(m, true)
		}
		return c.result(m, false)
	case "node":
		return c.result(m, c.child(AddrReverseNode, c.reverseLabel(a.addr(0))))
	case "rentPrice":
		return c.result(m, c.price(a.str(0), a.num(1)), big.NewInt(0))
	case "makeCommitment":
		return c.result(m, c.hash(pack(m.Inputs, a...)))
	}
	panic(m.Sig)
}
func (c *call) available(s string) bool {
	h := c.hash([]byte(s))
	return validLabel(s) && !c.has("param.reserved", h) && c.availableID(new(big.Int).SetBytes(h[:]))
}
func (c *call) price(label string, duration *big.Int) *big.Int {
	check(validLabel(label), "InvalidLabel")
	tier := uint64(5)
	if len(label) == 3 {
		tier = 3
	} else if len(label) == 4 {
		tier = 4
	}
	price := new(big.Int).Mul(c.num("param.price", word(tier)), duration)
	if price.BitLen() > 256 {
		panic(revert(common.FromHex("4e487b71" + "0000000000000000000000000000000000000000000000000000000000000011")))
	}
	return price.Div(price, big.NewInt(365*86400))
}
func validLabel(s string) bool {
	if len(s) < 3 || len(s) > 63 || s[0] == '-' || s[len(s)-1] == '-' {
		return false
	}
	for _, r := range s {
		if !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-') {
			return false
		}
	}
	return true
}
