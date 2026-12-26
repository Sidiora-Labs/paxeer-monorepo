package names

import "math/big"

func (c *call) version(n Hash) Hash { return c.get("node.version", n) }
func (c *call) digest(n Hash) Hash  { return c.child(n, Hash{}) }

// A label hash cannot be recovered from the namehash. Store it on the
// second level so descendants can check expiry without any caller hints.
func (c *call) alive(n Hash, writing bool) bool {
	if root(n) {
		return true
	}
	for depth := 0; depth <= 8; depth++ {
		if c.version(n) == (Hash{}) {
			return false
		}
		parent := c.get("node.parent", n)
		if c.get("node.parentVersion", n) != c.version(parent) {
			return false
		}
		switch parent {
		case PaxNode:
			expiry := c.num("token.expiry", c.get("node.label", n))
			if writing {
				return expiry.Cmp(c.now()) > 0
			}
			return expiry.Sign() > 0 && !c.ended(expiry)
		case AddrReverseNode:
			return true
		case Hash{}, ReverseNode:
			return false
		}
		n = parent
	}
	return false
}
func (c *call) authorize(n Hash, records bool) {
	check(!root(n) && c.alive(n, true), "Unauthorised")
	o := c.addr("node.owner", n)
	check(o != (Address{}), "Unauthorised")
	if o == c.caller {
		return
	}
	check(records && c.get("node.parent", n) != AddrReverseNode &&
		c.has("records.operator", addressWord(o), addressWord(c.caller)), "Unauthorised")
}

func (c *call) clear(n Hash) {
	v := c.version(n)
	if v != (Hash{}) {
		if c.has("rec.addr", n, v) {
			c.emit("AddrChanged(bytes32,address)", n, Address{})
		}
		slot := c.digest(n)
		if c.load(slot) != (Hash{}) {
			c.store(slot, Hash{})
			c.emit("ContenthashChanged(bytes32,bytes)", n, []byte{})
		}
		if c.addr("node.resolver", n) != Contract {
			c.setResolver(n, Contract)
		}
		if c.has("node.ttl", n) {
			c.setTTL(n, 0)
		}
	}
	next := new(big.Int).Add(v.Big(), big.NewInt(1))
	check(next.BitLen() <= 256, "InvalidRecord")
	c.put("node.version", vToHash(next), n)
}
func (c *call) setResolver(n Hash, r Address) {
	c.put("node.resolver", addressWord(r), n)
	c.emit("NewResolver(bytes32,address)", n, r)
}
func (c *call) setTTL(n Hash, ttl uint64) {
	c.put("node.ttl", word(ttl), n)
	c.emit("NewTTL(bytes32,uint64)", n, ttl)
}
func (c *call) give(parent, label, n Hash, owner Address) {
	c.put("node.owner", addressWord(owner), n)
	c.emit("NewOwner(bytes32,bytes32,address)", parent, label, owner)
}
func (c *call) makeNode(parent, label, n Hash, depth uint64) {
	check(depth <= 8 && !root(n), "InvalidRecord")
	c.clear(n)
	c.put("node.parent", parent, n)
	c.put("node.parentVersion", c.version(parent), n)
	c.put("node.depth", word(depth), n)
	if parent == PaxNode {
		c.put("node.label", label, n)
	}
}
func (c *call) registry(m method, a args) []byte {
	if m.RawName == "setApprovalForAll" {
		operator := a.addr(0)
		check(operator != c.caller, "Unauthorised")
		c.put("token.operator", flag(a[1].(bool)), addressWord(c.caller), addressWord(operator))
		c.emit("ApprovalForAll(address,address,bool)", c.caller, operator, a[1])
		return nil
	}
	n := a.hash(0)
	c.authorize(n, m.RawName == "setResolver" || m.RawName == "setTTL")
	switch m.RawName {
	case "setResolver":
		c.setResolver(n, a.addr(1))
	case "setTTL":
		c.setTTL(n, a[1].(uint64))
	case "setOwner", "setRecord":
		owner := a.addr(1)
		check(owner != Contract, "InvalidRecipient")
		if owner != c.caller {
			c.clear(n)
		}
		c.put("node.owner", addressWord(owner), n)
		c.emit("Transfer(bytes32,address)", n, owner)
		if m.RawName == "setRecord" {
			c.setResolver(n, a.addr(2))
			c.setTTL(n, a[3].(uint64))
		}
	case "setSubnodeOwner", "setSubnodeRecord":
		label, owner := a.hash(1), a.addr(2)
		check(owner != Contract, "InvalidRecipient")
		sub := c.child(n, label)
		if !c.alive(sub, false) || c.addr("node.owner", sub) != owner {
			c.makeNode(n, label, sub, c.num("node.depth", n).Uint64()+1)
		}
		c.give(n, label, sub, owner)
		if m.RawName == "setSubnodeOwner" {
			return c.result(m, sub)
		}
		c.setResolver(sub, a.addr(3))
		c.setTTL(sub, a[4].(uint64))
	default:
		panic(m.Sig)
	}
	return nil
}
