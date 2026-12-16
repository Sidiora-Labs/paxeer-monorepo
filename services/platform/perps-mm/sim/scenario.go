package sim

// ProofScenario exercises the BTC book on either side of a UTC funding hour.
func ProofScenario() Scenario {
	s := Scenario{Accounts: map[string]string{"house": "1000000", "buyer": "1000000", "stop": "1000000", "levered": "2400", "seller": "1000000", "depth": "1000000"}}
	for h := int64(1); h <= 320; h++ {
		price := "60000"
		if h == 41 {
			price = "60100"
		}
		if h >= 241 {
			price = "59500"
		} else if h >= 210 {
			price = "59435"
		}
		s.Blocks = append(s.Blocks, Block{Height: h, TimeMS: 1800000000000 + (h-161)*1000, Prices: []Price{{Index: price}}})
	}
	add := func(h int, calls ...Call) { b := &s.Blocks[h-1]; b.Calls = append(b.Calls, calls...) }
	quote := func(label string, buy bool, p, usd string) Call {
		return Call{Account: "house", Op: "place", Label: label, Cloid: label, Buy: buy, Limit: p, USD: usd, TIF: 3, Deadline: 1800000900}
	}
	ladder := func(h int, g string) {
		add(h, quote(g+"b1", true, "59990", "599.9"), quote(g+"b2", true, "59980", "599.8"),
			quote(g+"a1", false, "60010", "600.1"), quote(g+"a2", false, "60020", "600.2"))
	}
	cancel := func(label string) Call { return Call{Op: "cancel", Account: "house", Label: label} }
	buy := func(usd string) Call {
		return Call{Account: "buyer", Op: "place", Buy: true, Type: 4, TIF: 1, USD: usd}
	}
	ladder(2, "x")
	race := cancel("xa1")
	race.Delay, race.Priority = 1, 1
	add(3, buy("240"), race)
	add(4, buy("960"))
	add(5, cancel("xb1"), cancel("xb2"))
	ladder(5, "y")
	add(6, quote("cross", true, "60020", "600.2"))
	// A non-crossing stop limit joins behind the older bid even with IOC.
	add(40, Call{Account: "stop", Op: "place", Label: "stop", Buy: true, Type: 1, TIF: 1, Trigger: "60050", Limit: "59990", USD: "599.9"})
	add(60, Call{Account: "buyer", Op: "place", ReduceOnly: true, Limit: "60500", USD: "1210"})
	add(61, Call{Account: "buyer", Op: "place", Type: 4, TIF: 1, ReduceOnly: true, USD: "300"})
	add(90, Call{Op: "pause"}, quote("paused", true, "59980", "599.8"))
	add(92, Call{Op: "resume"}, quote("back", true, "59980", "599.8"))
	add(180, cancel("back"))
	add(209, cancel("yb1"), cancel("yb2"), Call{Op: "cancel", Account: "stop", Label: "stop"})
	// Isolate the liquidation bid from the house. The first two 20% slices
	// are separated by the keeper's 30-second cooldown.
	add(210, Call{Account: "levered", Op: "place", Buy: true, Limit: "60000", USD: "240000", Leverage: "200"},
		Call{Account: "seller", Op: "place", Type: 4, TIF: 1, USD: "240000"},
		Call{Account: "depth", Op: "place", Buy: true, Limit: "59435", USD: "237740"})
	add(250, quote("zb1", true, "59420", "594.2"), quote("zb2", true, "59410", "594.1"))
	return s
}
