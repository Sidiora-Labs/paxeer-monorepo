package names

import (
	"math/big"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/tracing"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

func (c *call) charge(n uint64) {
	if c.gas < n {
		panic(outOfGas{})
	}
	if c.hooks != nil && c.hooks.OnGasChange != nil {
		c.hooks.OnGasChange(c.gas, c.gas-n, tracing.GasChangeCallPrecompiledContract)
	}
	c.gas -= n
}
func words(size int) uint64 { return uint64((size + 31) / 32) }
func (c *call) hash(data []byte) Hash {
	c.charge(30 + 6*words(len(data)))
	return crypto.Keccak256Hash(data)
}
func (c *call) child(p, h Hash) Hash { c.charge(42); return Child(p, h) }
func (c *call) slot(tag string, keys ...Hash) Hash {
	c.charge(30 + 6*words(len(prefix)+len(tag)+1+32*len(keys)))
	return Slot(tag, keys...)
}
func (c *call) load(k Hash) Hash {
	c.charge(2100)
	return c.evm.StateDB.GetState(Contract, k)
}
func (c *call) get(tag string, keys ...Hash) Hash     { return c.load(c.slot(tag, keys...)) }
func (c *call) addr(tag string, keys ...Hash) Address { return asAddress(c.get(tag, keys...)) }
func (c *call) has(tag string, keys ...Hash) bool     { return c.get(tag, keys...) != (Hash{}) }
func (c *call) num(tag string, keys ...Hash) *big.Int { return c.get(tag, keys...).Big() }
func (c *call) store(k, v Hash) {
	cost := uint64(5000)
	if v != (Hash{}) && c.load(k) == (Hash{}) {
		cost = 20000
		if cfg := c.evm.ChainConfig(); cfg != nil && cfg.PaxSstoreSetGasEIP2200 != nil {
			cost = max(cost, *cfg.PaxSstoreSetGasEIP2200)
		}
	}
	c.charge(cost)
	c.evm.StateDB.SetState(Contract, k, v)
}
func (c *call) put(tag string, value Hash, keys ...Hash) { c.store(c.slot(tag, keys...), value) }
func (c *call) stringLen(base Hash) int {
	n := c.load(base).Big()
	check(n.Cmp(big.NewInt(2048)) <= 0, "InvalidRecord")
	return int(n.Uint64())
}
func (c *call) readString(base Hash) string {
	n := c.stringLen(base)
	b := make([]byte, 0, n)
	for i := uint64(0); i < words(n); i++ {
		h := c.load(c.child(base, word(i)))
		b = append(b, h[:min(32, n-len(b))]...)
	}
	return string(b)
}
func (c *call) writeString(base Hash, s string) {
	old := c.stringLen(base)
	c.store(base, word(uint64(len(s))))
	for i := uint64(0); i < words(max(len(s), old)); i++ {
		var h Hash
		if int(i)*32 < len(s) {
			copy(h[:], s[i*32:])
		}
		c.store(c.child(base, word(i)), h)
	}
}

func (c *call) emit(name string, args ...any) {
	event, ok := events[name]
	if !ok || len(args) != len(event.Inputs) {
		panic("invalid names event " + name)
	}
	topics := []Hash{event.ID}
	var plain []any
	for i, arg := range args {
		if !event.Inputs[i].Indexed {
			plain = append(plain, arg)
			continue
		}
		var topic Hash
		switch v := arg.(type) {
		case string:
			topic = c.hash([]byte(v))
		case Address:
			topic = addressWord(v)
		case Hash:
			topic = v
		case *big.Int:
			topic = common.BigToHash(v)
		case uint8:
			topic = word(uint64(v))
		default:
			panic("invalid names event")
		}
		topics = append(topics, topic)
	}
	data := pack(event.Inputs.NonIndexed(), plain...)
	c.charge(375 + 375*uint64(len(topics)) + 8*uint64(len(data)))
	c.evm.StateDB.AddLog(&types.Log{Address: Contract, Topics: topics, Data: data})
}
