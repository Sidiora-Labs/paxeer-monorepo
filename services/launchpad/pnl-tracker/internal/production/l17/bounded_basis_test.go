package l17

import "testing"

func TestBoundedOpeningAdvancesBySuffix(t *testing.T) {
	p := Position{PositionID: "held", CompleteFromHeight: "123", BalanceRaw: "15", KnownQuantityRaw: "0", UnknownQuantityRaw: "15", KnownRemainingCostUsdlRaw: "0", KnownRealizedSubtotalUsdlRaw: "0", RealizedBasisQuality: statusPartial}
	// The ledger cannot independently see the 15 units at the boundary.
	next, err := readTransferBasis(Holding{Balance: "3"}, p.Wallet, p, []byte(`[{"quantity":"3","incoming":true,"quote":"7"}]`))
	if err != nil || next.BalanceRaw != "18" || next.KnownQuantityRaw != "3" || next.UnknownQuantityRaw != "15" || next.KnownRemainingCostUsdlRaw != "7" || next.RealizedBasisQuality != statusPartial || next.CompleteFromHeight != "123" {
		t.Fatal(next, err)
	}
}
