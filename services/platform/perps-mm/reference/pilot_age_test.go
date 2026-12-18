package reference

import "testing"

func TestPilotAgeKeepsIndependentHeadLimit(t *testing.T) {
	c := Clock{WallMS: 20000, ChainMS: 19000}
	if !PilotAge(c, 10001, 10000) || PilotAge(c, 9999, 10000) || PilotAge(c, 20001, 10000) {
		t.Fatal("feed age boundary")
	}
	c.ChainMS = 14000
	if PilotAge(c, 14000, 10000) {
		t.Fatal("stalled head")
	}
}
