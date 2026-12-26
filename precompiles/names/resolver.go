package names

import (
	"bytes"
	"encoding/hex"
)

func validateRecord(m method, a args) {
	switch m.RawName {
	case "setName":
		check(len(a.str(1)) <= 255, "InvalidRecord")
	case "setText":
		check(len(a.str(1)) <= 128 && len(a.str(2)) <= 2048, "InvalidRecord")
	case "setContenthash":
		b := a[1].([]byte)
		check(len(b) == 0 || len(b) == 36 && bytes.Equal(b[:4], []byte("pax1")), "PaxContenthashForm")
	}
}
func (c *call) resolver(m method, a args, registering bool) []byte {
	n := a.hash(0)
	if !registering {
		c.authorize(n, true)
	}
	if m.RawName == "setText" || m.RawName == "setContenthash" {
		check(!c.has("resolver.frozen", n), "NodeFrozen")
	}
	validateRecord(m, a)
	switch m.RawName {
	case "setAddr":
		c.put("rec.addr", addressWord(a.addr(1)), n, c.version(n))
		c.emit("AddrChanged(bytes32,address)", n, a.addr(1))
	case "setName":
		c.setName(n, a.str(1))
	case "setText":
		c.writeString(c.slot("rec.text", n, c.version(n), c.hash([]byte(a.str(1)))), a.str(2))
		c.emit("TextChanged(bytes32,string,string,string)", n, a.str(1), a.str(1), a.str(2))
	case "setContenthash":
		b := a[1].([]byte)
		var h Hash
		if len(b) != 0 {
			copy(h[:], b[4:])
		}
		c.store(c.digest(n), h)
		c.emit("ContenthashChanged(bytes32,bytes)", n, b)
	default:
		panic(m.Sig)
	}
	return nil
}
func (c *call) setName(n Hash, name string) {
	c.writeString(c.slot("rec.name", n, c.version(n)), name)
	c.emit("NameChanged(bytes32,string)", n, name)
}
func (c *call) reverseLabel(account Address) Hash {
	return c.hash([]byte(hex.EncodeToString(account[:])))
}
func (c *call) reverse(m method, a args) []byte {
	switch m.RawName {
	case "setName":
		return c.result(m, c.setReverse(c.caller, c.caller, a.str(0)))
	case "setNameForAddr":
		check(c.caller == a.addr(0) || c.caller == Contract, "Unauthorised")
		check(a.addr(2) == Contract, "InvalidConfiguration")
		return c.result(m, c.setReverse(a.addr(0), a.addr(1), a.str(3)))
	}
	panic(m.Sig)
}
func (c *call) setReverse(account, owner Address, name string) Hash {
	check(len(name) <= 255, "InvalidRecord")
	check(owner != Contract, "InvalidRecipient")
	label := c.reverseLabel(account)
	n := c.child(AddrReverseNode, label)
	if !c.alive(n, false) || c.addr("node.owner", n) != owner {
		c.makeNode(AddrReverseNode, label, n, 0)
	}
	for _, holder := range []Address{Contract, owner} {
		c.give(AddrReverseNode, label, n, holder)
		c.setResolver(n, Contract)
		c.setTTL(n, 0)
		if holder == Contract {
			c.setName(n, name)
		}
	}
	return n
}
