// Package contract describes chain 125 wire version 1. No transport or signer.
package contract

//go:generate go run ./internal/generate

import (
	"bytes"
	_ "embed"
	"errors"
	"fmt"
	"math/big"
	"reflect"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
)

const (
	Version = 1
	ChainID = 125
	Perps   = "0x0000000000000000000000000000000000001015"
	Feed    = "0x0000000000000000000000000000000000001020"
)

//go:embed perps.v1.json
var perpsJSON []byte

//go:embed pricefeed.v1.json
var feedJSON []byte

type binding struct{ input, output any }
type Codec struct {
	wire   abi.ABI
	types  map[string]binding
	byType map[reflect.Type]string
}

func newCodec(raw []byte, types map[string]binding) *Codec {
	wire, err := abi.JSON(bytes.NewReader(raw))
	if err != nil {
		panic(err)
	}
	c := &Codec{wire, types, make(map[reflect.Type]string)}
	for k, b := range types {
		c.byType[reflect.TypeOf(b.input)] = k
		if b.output != nil {
			c.byType[reflect.TypeOf(b.output)] = k
		}
	}
	return c
}

var Venue = newCodec(perpsJSON, perpsBindings)
var PriceFeed = newCodec(feedJSON, pricefeedBindings)

var invalid = errors.New("contract v1: invalid ABI value")

// go-ethereum's integer packer reduces modulo 2^256. Reject lossy encodings.
func valid(t abi.Type, v reflect.Value) bool {
	switch t.T {
	case abi.TupleTy:
		for i, elem := range t.TupleElems {
			if !valid(*elem, v.Field(i)) {
				return false
			}
		}
	case abi.SliceTy:
		for i := 0; i < v.Len(); i++ {
			if !valid(*t.Elem, v.Index(i)) {
				return false
			}
		}
	case abi.IntTy, abi.UintTy:
		if t.Size == 256 {
			n := v.Interface().(*big.Int)
			if n == nil {
				return false
			}
			if t.T == abi.UintTy {
				return n.Sign() >= 0 && n.BitLen() <= 256
			}
			if n.Sign() < 0 {
				n = new(big.Int).Not(n)
			}
			return n.BitLen() <= 255
		}
	}
	return true
}

func pack(args abi.Arguments, x any) ([]byte, error) {
	v := reflect.ValueOf(x)
	values := make([]any, len(args))
	for i, a := range args {
		if !valid(a.Type, v.Field(i)) {
			return nil, fmt.Errorf("%w: %s", invalid, a.Name)
		}
		values[i] = v.Field(i).Interface()
	}
	return args.Pack(values...)
}

// Tuples returned by geth are anonymous structs with JSON tags.
func assign(dst, src reflect.Value) {
	if src.Type().ConvertibleTo(dst.Type()) {
		dst.Set(src.Convert(dst.Type()))
		return
	}
	dst.Set(reflect.MakeSlice(dst.Type(), src.Len(), src.Len()))
	for i := 0; i < src.Len(); i++ {
		assign(dst.Index(i), src.Index(i))
	}
}

func unpack(args abi.Arguments, prototype any, data []byte) (any, error) {
	values, err := args.Unpack(data)
	if err != nil {
		return nil, err
	}
	v := reflect.New(reflect.TypeOf(prototype)).Elem()
	for i, x := range values {
		assign(v.Field(i), reflect.ValueOf(x))
	}
	x := v.Interface()
	canonical, err := pack(args, x)
	if err != nil || !bytes.Equal(data, canonical) {
		return nil, invalid
	}
	return x, nil
}

// EncodeCall accepts a generated Args value, including the specific overload.
func (c *Codec) EncodeCall(x any) ([]byte, error) {
	key := c.byType[reflect.TypeOf(x)]
	m, ok := c.wire.Methods[key]
	if !ok || reflect.TypeOf(x) != reflect.TypeOf(c.types[key].input) {
		return nil, invalid
	}
	if batch, ok := x.(FeedGetPricesArgs); ok && len(batch.MarketIds) > 64 {
		return nil, invalid
	}
	b, err := pack(m.Inputs, x)
	if err != nil {
		return nil, err
	}
	return append(bytes.Clone(m.ID), b...), nil
}

func (c *Codec) DecodeCall(data []byte) (string, any, error) {
	m, err := c.wire.MethodById(data)
	if err != nil {
		return "", nil, err
	}
	x, err := unpack(m.Inputs, c.types[m.Name].input, data[4:])
	return m.Sig, x, err
}
func (c *Codec) EncodeResult(x any) ([]byte, error) {
	k := c.byType[reflect.TypeOf(x)]
	m, ok := c.wire.Methods[k]
	if !ok || reflect.TypeOf(c.types[k].output) != reflect.TypeOf(x) {
		return nil, invalid
	}
	return pack(m.Outputs, x)
}
func (c *Codec) DecodeResult(args any, data []byte) (any, error) {
	k := c.byType[reflect.TypeOf(args)]
	m, ok := c.wire.Methods[k]
	if !ok || reflect.TypeOf(c.types[k].input) != reflect.TypeOf(args) {
		return nil, invalid
	}
	return unpack(m.Outputs, c.types[k].output, data)
}

// Indexed fields in v1 are all static single words.
func (c *Codec) EncodeEvent(x any) ([]common.Hash, []byte, error) {
	ev, ok := c.wire.Events[c.byType[reflect.TypeOf(x)]]
	if !ok {
		return nil, nil, invalid
	}
	topics := []common.Hash{ev.ID}
	var args abi.Arguments
	var values []any
	v := reflect.ValueOf(x)
	for i, a := range ev.Inputs {
		f := v.Field(i)
		if !valid(a.Type, f) {
			return nil, nil, invalid
		}
		if a.Indexed {
			b, err := (abi.Arguments{a}).Pack(f.Interface())
			if err != nil {
				return nil, nil, err
			}
			topics = append(topics, common.BytesToHash(b))
		} else {
			args = append(args, a)
			values = append(values, f.Interface())
		}
	}
	data, err := args.Pack(values...)
	return topics, data, err
}

func (c *Codec) DecodeEvent(topics []common.Hash, data []byte) (any, error) {
	if len(topics) == 0 {
		return nil, invalid
	}
	ev, err := c.wire.EventByID(topics[0])
	if err != nil {
		return nil, err
	}
	args := ev.Inputs.NonIndexed()
	if len(topics) != 1+len(ev.Inputs)-len(args) {
		return nil, invalid
	}
	values, err := args.Unpack(data)
	if err != nil {
		return nil, err
	}
	v := reflect.New(reflect.TypeOf(c.types[ev.Name].input)).Elem()
	j, k := 1, 0
	for i, a := range ev.Inputs {
		if a.Indexed {
			a.Indexed = false
			val, err := (abi.Arguments{a}).Unpack(topics[j][:])
			if err != nil {
				return nil, err
			}
			v.Field(i).Set(reflect.ValueOf(val[0]))
			j++
		} else {
			v.Field(i).Set(reflect.ValueOf(values[k]))
			k++
		}
	}
	x := v.Interface()
	ts, b, err := c.EncodeEvent(x)
	if err != nil || !reflect.DeepEqual(ts, topics) || !bytes.Equal(b, data) {
		return nil, invalid
	}
	return x, nil
}

func (c *Codec) DecodeRefusal(data []byte) (string, error) {
	if len(data) == 4 {
		for _, e := range c.wire.Errors {
			if bytes.Equal(data, e.ID[:4]) {
				return e.Name, nil
			}
		}
	}
	return abi.UnpackRevert(data)
}
