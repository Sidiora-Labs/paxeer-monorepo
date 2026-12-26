package names

import (
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/holiman/uint256"
	"math/big"
)

func vToHash(v *big.Int) Hash { return common.BigToHash(v) }
func (c *call) now() *big.Int { return new(big.Int).SetUint64(c.evm.Context.Time) }
func (c *call) ended(exp *big.Int) bool {
	return c.now().Cmp(new(big.Int).Add(exp, c.num("param.grace"))) > 0
}
func (c *call) availableID(id *big.Int) bool {
	e := c.num("token.expiry", vToHash(id))
	return e.Sign() == 0 || c.ended(e)
}
func (c *call) ownerToken(id *big.Int) Address {
	key := vToHash(id)
	owner := c.addr("token.owner", key)
	check(owner != (Address{}) && c.now().Cmp(c.num("token.expiry", key)) < 0, "NonexistentToken")
	return owner
}
func (c *call) controllerAllowed() bool {
	return c.caller == Contract || c.has("controller.enabled", addressWord(c.caller))
}
func (c *call) operator(owner Address) bool {
	return c.caller == owner || c.has("token.operator", addressWord(owner), addressWord(c.caller))
}
func (c *call) balance(owner Address, delta int64) {
	k := addressWord(owner)
	b := c.num("token.balance", k)
	b.Add(b, big.NewInt(delta))
	check(b.Sign() >= 0 && b.BitLen() <= 256, "InvalidRegistration")
	c.put("token.balance", vToHash(b), k)
}
func (c *call) registrar(m method, a args) []byte {
	switch m.RawName {
	case "approve":
		id := a.num(1)
		owner := c.ownerToken(id)
		check(a.addr(0) != owner && c.operator(owner), "Unauthorised")
		c.put("token.approved", addressWord(a.addr(0)), vToHash(id))
		c.emit("Approval(address,address,uint256)", owner, a.addr(0), id)
	case "transferFrom", "safeTransferFrom":
		id, from, to := a.num(2), a.addr(0), a.addr(1)
		check(c.ownerToken(id) == from && (c.operator(from) || c.addr("token.approved", vToHash(id)) == c.caller), "Unauthorised")
		check(validAuthority(to), "InvalidRecipient")
		c.transfer(id, from, to, false)
		if m.RawName == "safeTransferFrom" {
			c.charge(2100)
			if c.evm.StateDB.GetCodeSize(to) > 0 {
				var data []byte
				if len(a) == 4 {
					data = a[3].([]byte)
				}
				c.receive(from, to, id, data)
			}
		}
	case "reclaim":
		id := a.num(0)
		check(c.ownerToken(id) == c.caller, "Unauthorised")
		check(a.addr(1) != Contract, "InvalidRecipient")
		c.reclaim(vToHash(id), a.addr(1), false)
	case "register":
		check(c.availableID(a.num(0)), "Unavailable")
		check(validAuthority(a.addr(1)), "InvalidRegistration")
		return c.result(m, c.registerID(a.num(0), a.addr(1), a.num(2)))
	case "renew":
		return c.result(m, c.renewID(a.num(0), a.num(1)))
	default:
		panic(m.Sig)
	}
	return nil
}
func (c *call) transfer(id *big.Int, from, to Address, handover bool) {
	key := vToHash(id)
	c.put("token.approved", Hash{}, key)
	c.balance(from, -1)
	c.balance(to, 1)
	c.put("token.owner", addressWord(to), key)
	if handover {
		c.give(PaxNode, key, c.child(PaxNode, key), to)
	} else {
		c.reclaim(key, to, from != to)
	}
	c.emit("Transfer(address,address,uint256)", from, to, id)
}
func (c *call) reclaim(key Hash, to Address, moved bool) {
	n := c.child(PaxNode, key)
	if moved || c.addr("node.owner", n) != to {
		c.clear(n)
	}
	c.give(PaxNode, key, n, to)
}
func (c *call) receive(from, to Address, id *big.Int, data []byte) {
	selector := [4]byte{0x15, 0x0b, 0x7a, 0x02}
	args := contractABI.Methods["transferFrom"].Inputs
	args = append(args[:3:3], contractABI.Methods["setContenthash"].Inputs[1])
	input := append(selector[:], pack(args, c.caller, from, id, data)...)
	gas := c.gas - c.gas/64
	ret, left, err := c.evm.Call(Contract, to, input, gas, new(uint256.Int))
	c.gas = c.gas - gas + left
	if abort, ok := err.(vm.AbortError); ok && abort.IsAbortError() {
		panic(abort)
	}
	if err != nil {
		panic(revert(ret))
	}
	decoded(len(ret) >= 32 && [28]byte(ret[4:32]) == [28]byte{})
	check([4]byte(ret[:4]) == selector, "InvalidRecipient")
}
func (c *call) term(duration *big.Int) {
	check(duration.Cmp(c.num("param.minDuration")) >= 0 && duration.Cmp(c.num("param.maxDuration")) <= 0, "InvalidRegistration")
}
func (c *call) expiry(start, duration *big.Int) *big.Int {
	c.term(duration)
	end := new(big.Int).Add(start, duration)
	now := c.now()
	check(end.Cmp(now) > 0 && end.Cmp(new(big.Int).Add(now, c.num("param.maxDuration"))) <= 0 &&
		new(big.Int).Add(end, c.num("param.grace")).BitLen() <= 256, "InvalidRegistration")
	return end
}
func (c *call) registerID(id *big.Int, owner Address, duration *big.Int) *big.Int {
	end := c.expiry(c.now(), duration)
	key := vToHash(id)
	old := c.addr("token.owner", key)
	if old != (Address{}) {
		c.balance(old, -1)
		c.put("token.approved", Hash{}, key)
		c.emit("Transfer(address,address,uint256)", old, Address{}, id)
	}
	c.put("token.owner", addressWord(owner), key)
	c.balance(owner, 1)
	c.put("token.expiry", vToHash(end), key)
	n := c.child(PaxNode, key)
	c.makeNode(PaxNode, key, n, 0)
	c.give(PaxNode, key, n, owner)
	c.emit("Transfer(address,address,uint256)", Address{}, owner, id)
	c.emit("NameRegistered(uint256,address,uint256)", id, owner, end)
	return end
}
func (c *call) renewID(id, duration *big.Int) *big.Int {
	key := vToHash(id)
	old := c.num("token.expiry", key)
	check(old.Sign() != 0 && !c.ended(old), "InvalidRegistration")
	end := c.expiry(old, duration)
	c.put("token.expiry", vToHash(end), key)
	c.emit("NameRenewed(uint256,uint256)", id, end)
	return end
}
