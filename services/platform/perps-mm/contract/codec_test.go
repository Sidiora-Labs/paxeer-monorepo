package contract

import (
	"bytes"
	"encoding/json"
	"math/big"
	"os"
	"reflect"
	"testing"

	"github.com/ethereum/go-ethereum/accounts/abi"
)

func sample(v reflect.Value, n int64) {
	switch v.Kind() {
	case reflect.Struct:
		for i := 0; i < v.NumField(); i++ {
			sample(v.Field(i), n+int64(i))
		}
	case reflect.Pointer:
		v.Set(reflect.ValueOf(big.NewInt(n)))
	case reflect.Slice:
		v.Set(reflect.MakeSlice(v.Type(), 2, 2))
		sample(v.Index(0), n)
		sample(v.Index(1), n+1)
	case reflect.Array:
		v.Index(0).SetUint(uint64(n))
	case reflect.Bool:
		v.SetBool(true)
	case reflect.String:
		v.SetString("BTC")
	case reflect.Int64:
		v.SetInt(-n)
	default:
		v.SetUint(uint64(n))
	}
}
func value(x any) any { v := reflect.New(reflect.TypeOf(x)).Elem(); sample(v, 1); return v.Interface() }

func TestABIParity(t *testing.T) {
	for _, tc := range []struct {
		name string
		c    *Codec
		raw  []byte
	}{{"perps", Venue, perpsJSON}, {"pricefeed", PriceFeed, feedJSON}} {
		src, err := os.ReadFile("../../../../precompiles/" + tc.name + "/abi/abi.json")
		if err != nil {
			t.Fatal(err)
		}
		var compact bytes.Buffer
		if json.Compact(&compact, src) != nil || !bytes.Equal(compact.Bytes(), tc.raw) {
			t.Fatal("ABI layout drift", tc.name)
		}
		actual, err := abi.JSON(bytes.NewReader(src))
		if err != nil {
			t.Fatal(err)
		}
		c := tc.c
		if len(c.types) != len(actual.Methods)+len(actual.Events) {
			t.Fatal("binding count")
		}
		for k, m := range actual.Methods {
			t.Run(tc.name+"/"+m.Sig, func(t *testing.T) {
				a, r := value(c.types[k].input), value(c.types[k].output)
				data, err := c.EncodeCall(a)
				if err != nil || !bytes.Equal(data[:4], m.ID) {
					t.Fatal("selector", err)
				}
				sig, got, err := c.DecodeCall(data)
				if err != nil || sig != m.Sig || !reflect.DeepEqual(got, a) {
					t.Fatal("arguments", err)
				}
				data, err = c.EncodeResult(r)
				if err != nil {
					t.Fatal(err)
				}
				got, err = c.DecodeResult(a, data)
				if err != nil || !reflect.DeepEqual(got, r) {
					t.Fatal("return", err)
				}
			})
		}
		for k, e := range actual.Events {
			t.Run(tc.name+"/"+e.Name, func(t *testing.T) {
				x := value(c.types[k].input)
				topics, data, err := c.EncodeEvent(x)
				if err != nil || topics[0] != e.ID {
					t.Fatal("topic", err)
				}
				got, err := c.DecodeEvent(topics, data)
				if err != nil || !reflect.DeepEqual(got, x) {
					t.Fatal("event", err)
				}
				if _, err := c.DecodeEvent(topics[:len(topics)-1], data); err == nil {
					t.Fatal("short topics")
				}
			})
		}
		for k, e := range actual.Errors {
			got, err := c.DecodeRefusal(e.ID[:4])
			if err != nil || got != k {
				t.Fatal(k, err)
			}
		}
		t.Logf("%s: %d calls, %d events, %d errors", tc.name, len(actual.Methods), len(actual.Events), len(actual.Errors))
	}
}

func TestLimitsAndSigned(t *testing.T) {
	for _, id := range []*big.Int{nil, big.NewInt(-1), new(big.Int).Lsh(big.NewInt(1), 256)} {
		if _, err := Venue.EncodeCall(CancelOrderArgs{id}); err == nil {
			t.Fatal(id)
		}
	}
	if _, err := PriceFeed.EncodeCall(FeedGetPricesArgs{make([]*big.Int, 65)}); err == nil {
		t.Fatal("batch")
	}
	f := value(Fill{}).(Fill)
	f.MakerFeeUsd = big.NewInt(-123)
	topics, data, err := Venue.EncodeEvent(f)
	if err != nil {
		t.Fatal(err)
	}
	x, err := Venue.DecodeEvent(topics, data)
	if err != nil || !reflect.DeepEqual(x, f) {
		t.Fatal(x, err)
	}
	if _, err = Venue.DecodeEvent(topics, append(data, 0)); err == nil {
		t.Fatal("trailing data")
	}
	f.MakerFeeUsd.Lsh(big.NewInt(1), 255)
	if _, _, err = Venue.EncodeEvent(f); err == nil {
		t.Fatal("signed overflow")
	}
}

// The generated field order must agree with ABI names, even across adjacent
// fields with identical wire types (which a round trip alone cannot detect).
func TestBindingNames(t *testing.T) {
	for _, c := range []*Codec{Venue, PriceFeed} {
		for name, b := range c.types {
			if ev, ok := c.wire.Events[name]; ok {
				checkFields(t, b.input, ev.Inputs)
				continue
			}
			m := c.wire.Methods[name]
			checkFields(t, b.input, m.Inputs)
			checkFields(t, b.output, m.Outputs)
		}
	}
}
func checkFields(t *testing.T, x any, args abi.Arguments) {
	t.Helper()
	typ := reflect.TypeOf(x)
	if typ.NumField() != len(args) {
		t.Fatal(typ)
	}
	for i, a := range args {
		f := typ.Field(i)
		want := abi.ToCamelCase(a.Name)
		if want == "" {
			want = "Value"
		}
		if f.Name != want {
			t.Fatal(typ, f.Name, want)
		}
		kind, field := a.Type, f.Type
		if kind.T == abi.SliceTy {
			kind = *kind.Elem
			field = field.Elem()
		}
		if kind.T != abi.TupleTy {
			if kind.GetType() != field {
				t.Fatal(typ, field, kind.GetType())
			}
			continue
		}
		components := make(abi.Arguments, len(kind.TupleElems))
		for j, k := range kind.TupleElems {
			components[j] = abi.Argument{Name: kind.TupleRawNames[j], Type: *k}
		}
		checkFields(t, reflect.Zero(field).Interface(), components)
	}
}
