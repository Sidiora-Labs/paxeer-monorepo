package names

import (
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
	"math/big"
)

type Hash = common.Hash
type Address = common.Address

const (
	NamesAddress = "0x0000000000000000000000000000000000001028"
	ModuleName   = "names"
	NamesUpgrade = "v7.4.0"
	prefix       = "pax.names.v1/"
)

var (
	Contract        = common.HexToAddress(NamesAddress)
	PaxNode         = Child(Hash{}, crypto.Keccak256Hash([]byte("pax")))
	ReverseNode     = Child(Hash{}, crypto.Keccak256Hash([]byte("reverse")))
	AddrReverseNode = Child(ReverseNode, crypto.Keccak256Hash([]byte("addr")))
)

func Child(parent, label Hash) Hash          { return crypto.Keccak256Hash(parent[:], label[:]) }
func DigestSlot(node Hash) Hash              { return Child(node, Hash{}) }
func ChunkSlot(base Hash, index uint64) Hash { return Child(base, word(index)) }
func Slot(tag string, keys ...Hash) Hash {
	b := make([]byte, 0, len(prefix)+len(tag)+1+32*len(keys))
	b = append(b, prefix...)
	b = append(b, tag...)
	b = append(b, 0)
	for _, key := range keys {
		b = append(b, key[:]...)
	}
	return crypto.Keccak256Hash(b)
}
func word(n uint64) Hash { return common.BigToHash(new(big.Int).SetUint64(n)) }
func flag(b bool) Hash {
	if b {
		return word(1)
	}
	return Hash{}
}
func addressWord(a Address) Hash { return common.BytesToHash(a[:]) }
func asAddress(h Hash) Address   { return common.BytesToAddress(h[:]) }
func root(n Hash) bool {
	return n == (Hash{}) || n == PaxNode || n == ReverseNode || n == AddrReverseNode
}
