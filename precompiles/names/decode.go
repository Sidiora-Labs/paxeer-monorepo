package names

import (
	"encoding/binary"
	"github.com/ethereum/go-ethereum/accounts/abi"
)

func decoded(ok bool) {
	if !ok {
		panic(revert(nil))
	}
}
func lookup(input []byte) method {
	decoded(len(input) >= 4)
	m, ok := selectors[[4]byte(input[:4])]
	decoded(ok)
	return m
}

// All dynamic arguments in this ABI have one offset word in the head.
// Track the aggregate payload too, since offsets can alias a single tail.
type decoder struct {
	data      []byte
	remaining int
}

func (d *decoder) word(pos int) []byte {
	decoded(pos >= 0 && pos <= len(d.data)-32)
	return d.data[pos : pos+32]
}
func (d *decoder) size(pos int) int {
	w := d.word(pos)
	decoded([28]byte(w) == [28]byte{})
	n := binary.BigEndian.Uint32(w[28:])
	decoded(n <= uint32(len(d.data)))
	return int(n)
}
func (d *decoder) validate(t abi.Type, base, pos int) {
	w := d.word(pos)
	switch t.T {
	case abi.AddressTy:
		decoded([12]byte(w) == [12]byte{})
	case abi.FixedBytesTy:
		if t.Size == 4 {
			decoded([28]byte(w[4:]) == [28]byte{})
		}
	case abi.BoolTy:
		decoded([31]byte(w) == [31]byte{} && w[31] <= 1)
	case abi.UintTy:
		for _, b := range w[:32-t.Size/8] {
			decoded(b == 0)
		}
	case abi.StringTy, abi.BytesTy:
		offset := base + d.size(pos)
		n := d.size(offset)
		decoded(offset+32+n <= len(d.data))
		d.remaining -= n
		check(d.remaining >= 0, "InvalidRecord")
	case abi.SliceTy:
		offset := base + d.size(pos)
		count := d.size(offset)
		check(count <= 16, "InvalidRecord")
		for i := 0; i < count; i++ {
			d.validate(*t.Elem, offset+32, offset+32+i*32)
		}
	case abi.TupleTy:
		offset := base + d.size(pos)
		for i, elem := range t.TupleElems {
			d.validate(*elem, offset, offset+32*i)
		}
	default:
		panic(t.String())
	}
}
func (m method) decode(data []byte) args {
	d := decoder{data, len(data)}
	for i, input := range m.Inputs {
		d.validate(input.Type, 0, 32*i)
	}
	a, err := m.Inputs.Unpack(data)
	decoded(err == nil)
	return a
}

type recordCall struct {
	m method
	a args
}

func records(data [][]byte, node *Hash) []recordCall {
	calls := make([]recordCall, len(data))
	for i, input := range data {
		if node != nil {
			check(len(input) >= 36 && Hash(input[4:36]) == *node, "InvalidRecord")
		}
		m := lookup(input)
		allowed := m.role == resolver && (m.mode == write || m.mode == read && node == nil)
		if node == nil && m.RawName == "supportsInterface" {
			allowed = true
		}
		check(allowed, "InvalidRecord")
		calls[i] = recordCall{m, m.decode(input[4:])}
		if node != nil && m.mode == write {
			validateRecord(m, calls[i].a)
		}
	}
	return calls
}

func (c *call) multicall(m method, data [][]byte) []byte {
	results := make([][]byte, len(data))
	for i := range data {
		inner := records(data[i:i+1], nil)[0]
		c.guard(inner.m)
		results[i] = c.execute(inner.m, inner.a)
	}
	return c.result(m, results)
}
