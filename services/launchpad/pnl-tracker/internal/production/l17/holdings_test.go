package l17

import "testing"

func TestHoldingWholeCoinPreservesAccounting(t *testing.T) {
	p := fixture()
	p.BalanceRaw = "466049858609121"
	p.KnownQuantityRaw, p.UnknownQuantityRaw = p.BalanceRaw, "0"
	p.RealizedBasisQuality = statusComplete

	// The former live query scaled the raw reserve ratio by 10^30 and
	// labelled the coin with 18 decimals. Preserve the actual old answer.
	eighteen := 18
	p.MarkPrice.BaseAsset.Decimals = &eighteen
	p.MarkPrice.Numerator = "47240514218450152808914033"
	p.MarkPrice.Denominator = "1000000000000000000"
	before, oldValue, err := DeriveDisplay(p)
	if err != nil {
		t.Fatal(err)
	}

	six, eight, zero := 6, 8, 0
	for _, decimals := range []*int{&six, &eight, &zero, nil} {
		h := Holding{Token: token, Pool: wallet, Balance: p.BalanceRaw, PriceWad: "47240514218450", Decimals: decimals}
		after, err := h.Apply(p, wallet, p.SourceWatermark)
		if err != nil {
			t.Fatal(err)
		}
		_, value, err := DeriveDisplay(after)
		if err != nil {
			t.Fatal(err)
		}
		m := after.MarkPrice
		if decimals == nil {
			if m.BaseAsset.Decimals != nil || m.Source.AmountBasis != rawReserveBasis {
				t.Fatal("missing decimals presented as a whole-coin price")
			}
		} else if *m.BaseAsset.Decimals != *decimals || m.Source.AmountBasis != "provider_display" {
			t.Fatalf("wrong scale for %d decimals", *decimals)
		}
		t.Logf("mark %s/%s -> %s/%s (%s), raw USDL before/after: value %s/%s, cost %s/%s, realized %s/%s, unrealized %s/%s",
			before.MarkPrice.Numerator, before.MarkPrice.Denominator, m.Numerator, m.Denominator, m.Source.AmountBasis, oldValue, value, *before.RemainingCostUsdlRaw, *after.RemainingCostUsdlRaw, *before.RealizedPnlRaw, *after.RealizedPnlRaw, *before.UnrealizedPnlRaw, *after.UnrealizedPnlRaw)
		if value.String() != "22016434972" || oldValue.Cmp(value) != 0 || *before.RemainingCostUsdlRaw != *after.RemainingCostUsdlRaw || *before.RealizedPnlRaw != *after.RealizedPnlRaw || *before.UnrealizedPnlRaw != *after.UnrealizedPnlRaw {
			t.Fatal("accounting changed")
		}
	}
}

func TestReceiptOnlyHolding(t *testing.T) {
	h := Holding{Balance: "6", Token: "coin"}
	p, err := readTransferBasis(h, "wallet", []byte(`[{"quantity":"6","incoming":true,"quote":"31"},{"quantity":"4","incoming":true},{"quantity":"4","quote":"20"}]`))
	if err != nil || p.KnownQuantityRaw != "4" || p.UnknownQuantityRaw != "2" || p.KnownRemainingCostUsdlRaw != "21" || p.KnownRealizedSubtotalUsdlRaw != "0" || p.RealizedBasisQuality != statusPartial {
		t.Fatal(p, err)
	}
}

func TestClosedHoldingWithoutSnapshot(t *testing.T) {
	h := Holding{Balance: "0", Token: "coin"}
	p, err := readTransferBasis(h, "wallet", []byte(`[{"quantity":"3","incoming":true,"quote":"100"},{"quantity":"3","quote":"80"}]`))
	if err != nil || p.KnownRemainingCostUsdlRaw != "0" || p.KnownRealizedSubtotalUsdlRaw != "-20" {
		t.Fatal(p, err)
	}
}

func TestSwapDisplayWad(t *testing.T) {
	word := make([]byte, 32)
	word[31] = 19
	d := 6
	if swapDisplayWad(word, &d) != "19" || swapDisplayWad(word, nil) != "" || swapDisplayWad(nil, &d) != "" {
		t.Fatal("invalid reserve price")
	}
	d = 18
	if swapDisplayWad(word, &d) != "19000000000000" {
		t.Fatal("wrong whole-token scale")
	}
}
