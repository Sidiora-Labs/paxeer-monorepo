package bigint

import (
	"errors"
	"testing"
)

func TestMulDivCeil(t *testing.T) {
	for _, c := range []struct{ a, b, divisor, want string }{
		{"360", "100", "90", "400"},
		{"1200", "100", "150", "800"},
		{"1", "3", "2", "2"},
		{"0", Uint256Max, "1", "0"},
		{Uint256Max, Uint256Max, Uint256Max, Uint256Max},
		{Uint256Max, "2", "2", Uint256Max},
	} {
		if got, err := MulDivCeil(c.a, c.b, c.divisor); err != nil || got != c.want {
			t.Fatalf("MulDivCeil(%s, %s, %s) = %q, %v; want %s", c.a, c.b, c.divisor, got, err, c.want)
		}
	}
	for _, c := range []struct {
		a, b, divisor string
		want          error
	}{
		{"1", "1", "0", ErrDivideByZero},
		{"01", "1", "1", ErrInvalidRaw},
		{"1", "-1", "1", ErrInvalidRaw},
		{"1", "1", "1.5", ErrInvalidRaw},
		{Uint256Max, "2", "1", ErrOverflow},
		{Uint256Max, Uint256Max, "115792089237316195423570985008687907853269984665640564039457584007913129639934", ErrOverflow},
	} {
		if _, err := MulDivCeil(c.a, c.b, c.divisor); !errors.Is(err, c.want) {
			t.Fatalf("MulDivCeil(%s, %s, %s) error = %v; want %v", c.a, c.b, c.divisor, err, c.want)
		}
	}
}
