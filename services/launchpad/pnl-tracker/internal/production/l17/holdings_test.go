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
