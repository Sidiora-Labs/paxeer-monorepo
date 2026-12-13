package projectionstats

import (
	"math/big"
	"testing"
)

func TestReserveBookUsesCreationAndSync(t *testing.T) {
	supply := big.NewInt(1000)
	for _, tc := range []struct{ delta, reset, want int64 }{
		{0, 0, 0}, {-140, 0, 140}, {-100, 0, 100},
		// A 40-token donation only enters reserves on sync. The next sell
		// then adds its full input to that new base.
		{0, 900, 100}, {20, 900, 80}, {-20, 900, 120},
	} {
		var reset *syncEvent
		if tc.reset != 0 {
			reset = &syncEvent{tokenReserve: big.NewInt(tc.reset)}
		}
		book := reserveBook{tokenDelta: big.NewInt(tc.delta)}
		got, err := book.circulating(supply, reset)
		if err != nil || got.Int64() != tc.want {
			t.Fatalf("%+v: %v %v", tc, got, err)
		}
	}
	for _, delta := range []int64{-1001, 1} {
		if _, err := (reserveBook{tokenDelta: big.NewInt(delta)}).circulating(supply, nil); err == nil {
			t.Fatal("accepted impossible reserve")
		}
	}
}
