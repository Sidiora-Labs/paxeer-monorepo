package rest

import (
	"encoding/json"
	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
	"testing"
)

func TestProjectedReservesRequireUniqueSolution(t *testing.T) {
	row := store.PoolRegistryRow{Pool: "pool", Metadata: &store.TokenCreationMetadata{TotalSupply: "1000000000000000"}}
	row.Position.Height = "159"
	data := map[string]any{"poolAddress": "pool", "totalSupplyRaw": row.Metadata.TotalSupply, "circulatingSupplyRaw": "3576165143300", "spotPriceWad": "10071908809209", "realUsdlBalanceRaw": "35890000", "supplyValuationQuality": "verified", "circulationModel": "supply_minus_pool_reserve_v1", "watermark": map[string]string{"height": "159", "integrity": "healthy"}}
	read := func() (store.PoolReserves, bool) {
		raw, _ := json.Marshal(data)
		return projectedReserves(row, &store.PublicProjection{Payload: raw})
	}
	state, ok := read()
	if !ok || state.VirtualUsdl != "10000000000" || state.Token != "996423834856700" {
		t.Fatalf("reserves %v %v", state, ok)
	}
	data["spotPriceWad"] = "10071908809210"
	if _, ok = read(); ok {
		t.Fatal("inexact mark")
	}
	data["totalSupplyRaw"] = "2000000000000000000"
	row.Metadata.TotalSupply = "2000000000000000000"
	data["circulatingSupplyRaw"] = "0"
	if _, ok = read(); ok {
		t.Fatal("ambiguous effective reserve")
	}
}
