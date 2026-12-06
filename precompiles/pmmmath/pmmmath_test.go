// SPDX-License-Identifier: BUSL-1.1
package pmmmath

import (
	"bytes"
	"errors"
	"math/big"
	"os"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/vm"
)

func newTestPrecompile(t *testing.T) *Precompile {
	t.Helper()
	p, err := NewPrecompile()
	if err != nil {
		t.Fatal(err)
	}
	return p
}

// Every StateDB operation panics through the nil embedded interface.
type inaccessibleState struct{ vm.StateDB }

func runTest(p *Precompile, input []byte, delegate bool) ([]byte, error) {
	return p.Run(&vm.EVM{StateDB: inaccessibleState{}}, common.Address{}, common.Address{}, input, n(0), true, delegate, nil)
}

func assertRefusal(t *testing.T, got []byte, err error, name string) {
	t.Helper()
	if !errors.Is(err, vm.ErrExecutionReverted) {
		t.Fatalf("got error %v, want execution reverted", err)
	}
	reason, e := abi.UnpackRevert(got)
	if e != nil || reason != "LXP_PMMMATH_"+name {
		t.Fatalf("got refusal %q (%v), want LXP_PMMMATH_%s", reason, e, name)
	}
}

func TestGasTable(t *testing.T) {
	p := newTestPrecompile(t)
	for _, size := range []int{0, 1, 3, 4, 31, 32, 36, 132, 164, 196, 4096, 65536} {
		input := make([]byte, size)
		if got := p.RequiredGas(input); got != 2000+16*uint64(size) {
			t.Fatalf("size %d: gas %d", size, got)
		}
	}
	for name, method := range p.Methods {
		var args []interface{}
		for _, arg := range method.Inputs {
			switch arg.Type.T {
			case abi.BoolTy:
				args = append(args, false)
			case abi.BytesTy:
				args = append(args, []byte{})
			default:
				args = append(args, n(1))
			}
		}
		input, err := p.Pack(name, args...)
		if err != nil {
			t.Fatal(err)
		}
		if got := p.RequiredGas(input); got != 2000+16*uint64(len(input)) {
			t.Fatalf("%s: gas %d", name, got)
		}
	}
}

func TestCanonicalIntegrateABI(t *testing.T) {
	p := newTestPrecompile(t)
	const signature = "integrate(uint256,uint256,uint256,uint256,uint256)"
	method := p.Methods["integrate"]
	if method.Sig != signature || len(method.Outputs) != 2 || method.Outputs[0].Type.String() != "uint256" || method.Outputs[1].Type.String() != "uint256" {
		t.Fatalf("incorrect integrate ABI: %s, outputs %v", method.Sig, method.Outputs)
	}
	source, err := os.ReadFile("PmmMath.sol")
	if err != nil {
		t.Fatal(err)
	}
	declaration := "function integrate(uint256 v0, uint256 v1, uint256 v2, uint256 piWad, uint256 kWad) external pure returns (uint256 amountDown, uint256 amountUp);"
	if !strings.Contains(strings.Join(strings.Fields(string(source)), " "), declaration) {
		t.Fatal("Solidity integrate declaration differs from the five-input, two-output ABI")
	}
	for _, tc := range []struct{ v0, v1, v2, pi, k, down, up string }{
		{"10", "10", "9", "333333333333333333", "0", "0", "1"},
		{"10", "7", "3", "1000000000000000000", "500000000000000000", "11", "12"},
	} {
		args := canonicalWords(t, map[string]interface{}{
			"v0": tc.v0, "v1": tc.v1, "v2": tc.v2, "pi": tc.pi, "k": tc.k,
		}, "v0 v1 v2 pi k")
		input := canonicalCall(signature, args)
		if len(input) != 164 || p.RequiredGas(input) != 4624 {
			t.Fatal("incorrect canonical integrate calldata length or gas")
		}
		got, err := runTest(p, input, false)
		want := canonicalWords(t, map[string]interface{}{"down": tc.down, "up": tc.up}, "down up")
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("integrate: got %x (%v), want %x", got, err, want)
		}
		old := canonicalCall("integrate(uint256,uint256,uint256,uint256,uint256,bool)", append(args, make([]byte, 32)...))
		got, err = runTest(p, old, false)
		assertRefusal(t, got, err, "UNKNOWN_METHOD")
	}
}

func TestRefusals(t *testing.T) {
	p := newTestPrecompile(t)
	valid, err := p.Pack("integrate", n(100), n(100), n(90), wad, n(0))
	if err != nil {
		t.Fatal(err)
	}
	for _, input := range [][]byte{nil, {1}, {1, 2, 3}, valid[:len(valid)-1], append(append([]byte{}, valid...), 0)} {
		got, err := runTest(p, input, false)
		assertRefusal(t, got, err, "INVALID_INPUT")
	}
	got, err := runTest(p, []byte{0xff, 0xff, 0xff, 0xff}, false)
	assertRefusal(t, got, err, "UNKNOWN_METHOD")
	inner := canonicalSwapInput(t, readVectorsFrom(t, "oracle-swap", "testdata")[2].In)
	inner[31] = 2
	badBool := canonicalCall("quoteSwap(bytes)", canonicalBytes(inner))
	got, err = runTest(p, badBool, false)
	assertRefusal(t, got, err, "INVALID_INPUT")
	for _, input := range [][]byte{nil, valid} {
		got, err := runTest(p, input, true)
		assertRefusal(t, got, err, "DELEGATECALL")
	}
	got, err = p.Run(nil, common.Address{}, common.Address{}, valid, n(1), false, false, nil)
	assertRefusal(t, got, err, "NON_PAYABLE")
	for _, inner := range [][]byte{nil, {0}, make([]byte, 32)} {
		input, e := p.Pack("quoteSwap", inner)
		if e != nil {
			t.Fatal(e)
		}
		got, err = runTest(p, input, false)
		assertRefusal(t, got, err, "INVALID_INPUT")
	}
	dynamic, e := p.Pack("quoteSwap", []byte{1})
	if e != nil {
		t.Fatal(e)
	}
	dynamic[len(dynamic)-1] = 1
	got, err = runTest(p, dynamic, false)
	assertRefusal(t, got, err, "INVALID_INPUT")
}

func TestStatelessAndStatic(t *testing.T) {
	p := newTestPrecompile(t)
	if p.Address() != common.HexToAddress(PmmMathAddress) || p.GetName() != "pmmmath" || ContractVersion != "1.1.0" {
		t.Fatal("incorrect registration metadata")
	}
	input, err := p.Pack("integrate", n(100), n(100), n(90), wad, n(0))
	if err != nil {
		t.Fatal(err)
	}
	want := append(common.LeftPadBytes([]byte{10}, 32), common.LeftPadBytes([]byte{10}, 32)...)
	for _, readOnly := range []bool{true, false} {
		got, err := p.Run(nil, common.HexToAddress("0x1234"), common.HexToAddress("0x5678"), input, nil, readOnly, false, nil)
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("nil EVM: %x, %v", got, err)
		}
	}
	for i := 0; i < 8; i++ {
		t.Run(string(rune('a'+i)), func(t *testing.T) {
			t.Parallel()
			got, err := runTest(p, input, false)
			if err != nil || !bytes.Equal(got, want) {
				t.Fatalf("state access or nondeterministic result: %x, %v", got, err)
			}
		})
	}
}

func TestCheckedArithmetic(t *testing.T) {
	p := newTestPrecompile(t)
	for _, args := range [][]interface{}{
		{reserveLimit, n(100), n(90), wad, n(0)},
		{n(100), n(101), n(90), wad, n(0)},
		{n(100), n(100), n(0), wad, n(0)},
		{n(100), n(100), n(90), n(0), n(0)},
		{n(100), n(100), n(90), wad, add(wad, n(1))},
		{sub(reserveLimit, n(1)), sub(reserveLimit, n(1)), n(1), new(big.Int).Sub(new(big.Int).Lsh(n(1), 256), n(1)), wad},
	} {
		input, err := p.Pack("integrate", args...)
		if err != nil {
			t.Fatal(err)
		}
		got, err := runTest(p, input, false)
		if args[3].(*big.Int).Sign() == 0 {
			if err != nil || !bytes.Equal(got, make([]byte, 64)) {
				t.Fatalf("zero-price integral: %x, %v", got, err)
			}
			continue
		}
		assertRefusal(t, got, err, "OracleMathOverflow")
	}
	if got := down(new(big.Int).Lsh(n(1), 200), new(big.Int).Lsh(n(1), 100), new(big.Int).Lsh(n(1), 100)); got.Cmp(new(big.Int).Lsh(n(1), 200)) != 0 {
		t.Fatal("512-bit product truncated")
	}
}

func TestExpWad(t *testing.T) {
	for _, tc := range []struct{ in, out string }{
		{"0", "1000000000000000000"},
		{"-1000000000000000000", "367879441171442321"},
		{"-41446531673892822313", "0"},
		{"-42000000000000000000", "0"},
	} {
		if got := expWad(integer(tc.in)); got.String() != tc.out {
			t.Fatalf("exp(%s): %s, want %s", tc.in, got, tc.out)
		}
	}
}

func TestSwapInputUnchanged(t *testing.T) {
	cases := readVectorsFrom(t, "oracle-swap", "testdata")
	var in SwapInput
	decodeVector(t, &in, cases[28].In)
	p := newTestPrecompile(t)
	before, err := p.swapInput.Pack(in)
	if err != nil {
		t.Fatal(err)
	}
	_ = quoteSwap(in)
	after, err := p.swapInput.Pack(in)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(before, after) {
		t.Fatal("quote mutated its input")
	}
}

func TestSwapNormalizesSurplusReferences(t *testing.T) {
	p := newTestPrecompile(t)
	var balanced SwapInput
	decodeVector(t, &balanced, readVectorsFrom(t, "oracle-swap", "testdata")[28].In)
	balanced.Amount = n(1000000)
	for _, baseIn := range []bool{false, true} {
		for _, exactIn := range []bool{false, true} {
			balanced.BaseIn, balanced.ExactIn = baseIn, exactIn
			call := func(in SwapInput) ([]byte, error) {
				inner, err := p.swapInput.Pack(in)
				if err != nil {
					t.Fatal(err)
				}
				return runTest(p, canonicalCall("quoteSwap(bytes)", canonicalBytes(inner)), false)
			}
			want, err := call(balanced)
			if err != nil {
				t.Fatalf("balanced quote failed: %x (%v)", want, err)
			}
			for _, surplus := range [][2]int64{{1, 0}, {0, 1}, {1, 1}} {
				in := balanced
				in.State.RefBase = sub(in.State.ReserveBase, n(surplus[0]))
				in.State.RefQuote = sub(in.State.ReserveQuote, n(surplus[1]))
				got, err := call(in)
				if err != nil || !bytes.Equal(got, want) {
					reason, _ := abi.UnpackRevert(got)
					t.Errorf("baseIn=%t exactIn=%t surplus=%v: quote differs from normalized reserves: %s (%v)", baseIn, exactIn, surplus, reason, err)
				}
			}
		}
	}
}

func TestSwapAccruesLPFeeToInputReference(t *testing.T) {
	p := newTestPrecompile(t)
	cases := readVectorsFrom(t, "oracle-swap", "testdata")
	for _, direction := range []struct {
		name   string
		baseIn bool
	}{{"base-in", true}, {"quote-in", false}} {
		t.Run(direction.name, func(t *testing.T) {
			for _, kind := range []struct {
				name    string
				exactIn bool
			}{{"exact-in", true}, {"exact-out", false}} {
				t.Run(kind.name, func(t *testing.T) {
					for _, side := range []struct {
						name    string
						deficit bool
					}{{"deficit", true}, {"surplus", false}} {
						t.Run(side.name, func(t *testing.T) {
							var in SwapInput
							decodeVector(t, &in, cases[28].In)
							in.Config.Params.Curve.GammaWad = n(0)
							in.BaseIn, in.ExactIn, in.Amount = direction.baseIn, kind.exactIn, n(1000000)
							initialBaseIn := in.BaseIn
							if side.deficit {
								initialBaseIn = !initialBaseIn
							}
							in.State, _ = netTrade(in.State, initialBaseIn, n(1000000000))
							inner, err := p.swapInput.Pack(in)
							if err != nil {
								t.Fatal(err)
							}
							got, err := runTest(p, canonicalCall("quoteSwap(bytes)", canonicalBytes(inner)), false)
							if err != nil {
								reason, _ := abi.UnpackRevert(got)
								t.Fatalf("quote failed: %s (%v)", reason, err)
							}
							outer, err := p.Methods["quoteSwap"].Outputs.Unpack(got)
							if err != nil {
								t.Fatal(err)
							}
							decoded, err := p.swapResult.Unpack(outer[0].([]byte))
							if err != nil {
								t.Fatal(err)
							}
							result := *abi.ConvertType(decoded[0], new(SwapResult)).(*SwapResult)
							lpFee := sub(result.FeeAmount, result.ProtocolFee)
							if lpFee.Sign() <= 0 || result.ProtocolFee.Sign() <= 0 {
								t.Fatal("quote must accrue both LP and protocol fees")
							}
							beforeInput, beforeRef := in.State.ReserveQuote, in.State.RefQuote
							afterInput, afterRef := result.State.ReserveQuote, result.State.RefQuote
							beforeOutput, beforeOutputRef := in.State.ReserveBase, in.State.RefBase
							afterOutput, afterOutputRef := result.State.ReserveBase, result.State.RefBase
							if in.BaseIn {
								beforeInput, beforeRef = in.State.ReserveBase, in.State.RefBase
								afterInput, afterRef = result.State.ReserveBase, result.State.RefBase
								beforeOutput, beforeOutputRef = in.State.ReserveQuote, in.State.RefQuote
								afterOutput, afterOutputRef = result.State.ReserveQuote, result.State.RefQuote
							}
							if (beforeInput.Cmp(beforeRef) < 0) != side.deficit || (afterInput.Cmp(afterRef) < 0) != side.deficit {
								t.Fatal("quote did not stay on the requested side of the balance point")
							}
							if want := add(beforeRef, lpFee); afterRef.Cmp(want) != 0 {
								t.Fatalf("input reference %s, want %s (LP fee %s)", afterRef, want, lpFee)
							}
							if want := add(beforeInput, sub(result.AmountIn, result.ProtocolFee)); afterInput.Cmp(want) != 0 {
								t.Fatalf("input reserve %s, want %s", afterInput, want)
							}
							if afterOutputRef.Cmp(beforeOutputRef) != 0 || afterOutput.Cmp(sub(beforeOutput, result.AmountOut)) != 0 {
								t.Fatal("fee changed the output reserve or reference")
							}
						})
					}
				})
			}
		})
	}
}

func TestPendingJumpKeepsAcceptedAge(t *testing.T) {
	var in SwapInput
	decodeVector(t, &in, readVectorsFrom(t, "oracle-swap", "testdata")[7].In)
	in.NowMs = n(1001000)
	in.Config.Params.Guard.DEmaWad = wad
	acceptedTimestamp := in.State.LastBaseTimestampMs
	acceptedPrice := in.State.LastPriceWad
	for _, tc := range []struct {
		timestamp, confirmations int64
	}{
		{1000100, 1},
		{1000100, 1}, // A repeated observation cannot confirm its own jump.
		{1000050, 1},
		{1002000, 1}, // A future observation cannot advance confirmation.
		{1000200, 2},
		{1000300, 3},
	} {
		in.BaseRound.TimestampMs = n(tc.timestamp)
		s, price, age, reason := prepareSwap(in)
		if s.LastBaseTimestampMs.Cmp(acceptedTimestamp) != 0 || price.Cmp(acceptedPrice) != 0 || age.Cmp(n(1000)) != 0 {
			t.Fatalf("pending round %d refreshed accepted price or age", tc.timestamp)
		}
		if reason.Cmp(n(6)) != 0 || s.Mode.Cmp(n(2)) != 0 || s.ConfirmCount.Cmp(n(tc.confirmations)) != 0 {
			t.Fatalf("round %d: reason %s, mode %s, confirmations %s", tc.timestamp, reason, s.Mode, s.ConfirmCount)
		}
		wantObservation := max(n(1000100), min(n(tc.timestamp), n(1000300)))
		if tc.timestamp == 1002000 {
			wantObservation = in.State.LastReanchorMs
		}
		if s.LastReanchorMs.Cmp(wantObservation) != 0 {
			t.Fatalf("round %d: observation time %s, want %s", tc.timestamp, s.LastReanchorMs, wantObservation)
		}
		in.State = s
	}
	in.BaseRound.TimestampMs = n(1000400)
	s, price, age, reason := prepareSwap(in)
	if s.PendingPriceWad.Sign() != 0 || s.ConfirmCount.Sign() != 0 || reason.Sign() != 0 {
		t.Fatal("four distinct observations did not confirm the jump")
	}
	if s.LastBaseTimestampMs.Cmp(n(1000400)) != 0 || price.Cmp(in.BaseRound.IndexPrice) != 0 || age.Cmp(n(600)) != 0 {
		t.Fatal("confirmed round did not update accepted price and age")
	}
}

func quoteThroughABI(t *testing.T, p *Precompile, in SwapInput) SwapResult {
	t.Helper()
	inner, err := p.swapInput.Pack(in)
	if err != nil {
		t.Fatal(err)
	}
	input := canonicalCall("quoteSwap(bytes)", canonicalBytes(inner))
	got, err := runTest(p, input, false)
	if err != nil {
		reason, _ := abi.UnpackRevert(got)
		t.Fatalf("quote failed: %s (%v)", reason, err)
	}
	if gas := p.RequiredGas(input); gas != 2000+16*uint64(len(input)) {
		t.Fatalf("gas %d", gas)
	}
	outer, err := p.Methods["quoteSwap"].Outputs.Unpack(got)
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := p.swapResult.Unpack(outer[0].([]byte))
	if err != nil {
		t.Fatal(err)
	}
	return *abi.ConvertType(decoded[0], new(SwapResult)).(*SwapResult)
}

func TestParRecoveryCountsDistinctObservationTimes(t *testing.T) {
	p := newTestPrecompile(t)
	var in SwapInput
	decodeVector(t, &in, readVectorsFrom(t, "oracle-swap", "testdata")[20].In)
	in.Config.Params.Curve.GammaWad = n(0)
	in.State.ReserveBase, in.State.ReserveQuote = n(1000000000000), n(1000000000000)
	in.State.RefBase, in.State.RefQuote = n(1000000000000), n(1000000000000)
	in.State.AnchorWad, in.State.LastPriceWad, in.State.EmaPriceWad = wad, wad, wad
	in.State.Mode, in.State.OkCount, in.State.KEffWad = n(2), n(0), wad
	in.BaseRound.Ok, in.QuoteRound.Ok = false, false
	in.BaseIn, in.ExactIn, in.Amount = false, true, n(1000)
	in.PriceLimitWad = n(0)
	start := in.State.LastReanchorMs.Int64()
	sigma := in.State.Sigma2Wad
	needed := in.Config.Params.Guard.NOk.Int64()
	for count := int64(1); count <= needed; count++ {
		in.NowMs = n(start + count*1000)
		for repeat := 0; repeat < 2; repeat++ {
			in.BlockNumber = add(in.BlockNumber, n(1))
			result := quoteThroughABI(t, p, in)
			wantMode, wantCount, wantReason := n(2), n(count), n(0)
			if count == needed {
				wantMode, wantCount = n(0), n(0)
				if repeat == 0 {
					wantReason = n(11)
				}
			}
			if result.ModeBefore.Cmp(in.State.Mode) != 0 || result.ModeAfter.Cmp(wantMode) != 0 || result.State.OkCount.Cmp(wantCount) != 0 || result.Reason.Cmp(wantReason) != 0 {
				t.Fatalf("observation %d repeat %d: mode %s, count %s, reason %s", count, repeat, result.ModeAfter, result.State.OkCount, result.Reason)
			}
			if result.State.LastReanchorMs.Cmp(in.NowMs) != 0 || result.State.LastBaseTimestampMs.Sign() != 0 || result.State.LastQuoteTimestampMs.Sign() != 0 || result.State.Sigma2Wad.Cmp(sigma) != 0 {
				t.Fatal("par observation changed market timestamps or volatility, or lost its observation time")
			}
			in.State = result.State
		}
	}
}

func TestDispersionResetsPendingConfirmations(t *testing.T) {
	p := newTestPrecompile(t)
	for _, market := range []string{"base", "quote"} {
		t.Run(market, func(t *testing.T) {
			var in SwapInput
			decodeVector(t, &in, readVectorsFrom(t, "oracle-swap", "testdata")[28].In)
			in.Config.Params.Guard.DEmaWad = wad
			in.BaseIn, in.ExactIn, in.Amount = false, true, n(1000000)
			in.PriceLimitWad = n(0)
			in.BaseRound.IndexPrice = integer("6000000000000000000")
			in.BaseRound.MarkPrice = in.BaseRound.IndexPrice
			if market == "quote" {
				in.Config.QuoteMarket = n(12)
				in.QuoteRound.IndexPrice, in.QuoteRound.MarkPrice = wad, wad
				in.State.LastQuoteTimestampMs = in.State.LastBaseTimestampMs
			}
			acceptedPrice, acceptedTimestamp := in.State.LastPriceWad, in.State.LastBaseTimestampMs
			for i, tc := range []struct{ dispersion, confirmations, reason int64 }{
				{0, 1, 6}, {0, 2, 6}, {200, 0, 8},
				{0, 1, 6}, {0, 2, 6}, {0, 3, 6}, {200, 0, 8},
				{0, 1, 6}, {0, 2, 6}, {0, 3, 6}, {0, 0, 0},
			} {
				timestamp := n(1005000 + int64(i)*5000)
				in.NowMs = add(timestamp, n(1000))
				in.BaseRound.TimestampMs, in.QuoteRound.TimestampMs = timestamp, timestamp
				if market == "base" {
					in.BaseRound.DispersionBps = n(tc.dispersion)
				} else {
					in.QuoteRound.DispersionBps = n(tc.dispersion)
				}
				result := quoteThroughABI(t, p, in)
				if result.ModeAfter.Cmp(n(2)) != 0 || result.Reason.Cmp(n(tc.reason)) != 0 || result.State.ConfirmCount.Cmp(n(tc.confirmations)) != 0 || result.State.OkCount.Sign() != 0 {
					t.Fatalf("step %d: mode %s, reason %s, confirmations %s, recovery count %s", i, result.ModeAfter, result.Reason, result.State.ConfirmCount, result.State.OkCount)
				}
				wantPending := n(0)
				wantObservation := in.State.LastReanchorMs
				if tc.reason == 6 {
					wantPending, wantObservation = in.BaseRound.IndexPrice, timestamp
				} else if tc.reason == 0 {
					wantObservation = in.NowMs
				}
				if result.State.PendingPriceWad.Cmp(wantPending) != 0 || result.State.LastReanchorMs.Cmp(wantObservation) != 0 {
					t.Fatalf("step %d: pending price %s, observation time %s", i, result.State.PendingPriceWad, result.State.LastReanchorMs)
				}
				if tc.reason != 0 {
					if result.OraclePriceWad.Cmp(acceptedPrice) != 0 || result.State.LastBaseTimestampMs.Cmp(acceptedTimestamp) != 0 {
						t.Fatalf("step %d accepted an unconfirmed or dispersed round", i)
					}
				} else if result.OraclePriceWad.Cmp(in.BaseRound.IndexPrice) != 0 || result.State.LastBaseTimestampMs.Cmp(timestamp) != 0 {
					t.Fatal("four consecutive clean observations did not accept the jump")
				}
				in.State = result.State
			}
		})
	}
}

func TestReturningExactOutputSmallPrice(t *testing.T) {
	p := newTestPrecompile(t)
	var in SwapInput
	decodeVector(t, &in, readVectorsFrom(t, "oracle-swap", "testdata")[17].In)
	scale := n(1000000)
	in.Config.BaseDecimals = n(12)
	in.Config.Params.Guard.PriceMinWad = div(in.Config.Params.Guard.PriceMinWad, scale)
	in.Config.Params.Guard.PriceMaxWad = div(in.Config.Params.Guard.PriceMaxWad, scale)
	in.State.ReserveBase = mul(in.State.ReserveBase, scale)
	in.State.RefBase = mul(in.State.RefBase, scale)
	in.State.AnchorWad = div(in.State.AnchorWad, scale)
	in.State.LastPriceWad = div(in.State.LastPriceWad, scale)
	in.State.EmaPriceWad = div(in.State.EmaPriceWad, scale)
	in.NowMs = n(1001000)
	in.BaseIn, in.ExactIn, in.Amount = false, false, scale
	inner, err := p.swapInput.Pack(in)
	if err != nil {
		t.Fatal(err)
	}
	got, err := runTest(p, canonicalCall("quoteSwap(bytes)", canonicalBytes(inner)), false)
	if err != nil {
		reason, _ := abi.UnpackRevert(got)
		t.Fatalf("feasible ABI quote reverted: %s (%v)", reason, err)
	}
	outer, err := p.Methods["quoteSwap"].Outputs.Unpack(got)
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := p.swapResult.Unpack(outer[0].([]byte))
	if err != nil {
		t.Fatal(err)
	}
	result := *abi.ConvertType(decoded[0], new(SwapResult)).(*SwapResult)
	if result.AmountOut.Cmp(in.Amount) != 0 || result.AmountIn.Sign() <= 0 {
		t.Fatalf("incorrect exact output amounts: in %s, out %s", result.AmountIn, result.AmountOut)
	}
	s := OraclePoolState{
		ReserveBase: n(9000000), ReserveQuote: n(11000000000000),
		RefBase: n(10000000), RefQuote: n(10000000000000),
		AnchorWad: integer("1000000000000000000000000"), KEffWad: integer("100000000000000000"),
	}
	_, available := netTrade(s, true, n(1))
	if available.Cmp(n(1000000)) < 0 {
		t.Fatalf("one input unit only returns %s", available)
	}
	defer func() {
		if e := recover(); e != nil {
			t.Fatalf("feasible exact output panicked: %v", e)
		}
	}()
	if got := netForOutput(s, true, n(1000000)); got.Cmp(n(1)) != 0 {
		t.Fatalf("input %s, want 1", got)
	}
}
