package types

import (
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
)

// Goal-2 additions to the pricefeed store (shared seam: exact bytes in every goal-2 task that needs them).
//
// Nothing here is written below the goal-2 plan height: the flags are absent (all false) until the plan
// handler sets them, and the aggregate extension is written only while V2Live is true.
var (
	// AggregateExtPrefix holds the stage-2b extension of each market's aggregate.
	AggregateExtPrefix = []byte{0x07}
	// Goal2FlagsKey holds the goal-2 live flags.
	Goal2FlagsKey = []byte{0x08}
)

// AggregateExtKey holds the aggregate extension of a market.
func AggregateExtKey(marketID uint64) []byte { return join(AggregateExtPrefix, u64(marketID)) }

// Goal2Flags are the live flags the goal-2 upgrade plan sets.
type Goal2Flags struct {
	// V2Live: aggregation writes AggregateExt, 0x1020 serves getRound/getRounds, aggregate logs are emitted.
	V2Live bool `json:"v2_live"`
	// OpenAggregationLive: the sequencer admits the price lane at block Open and aggregates before EVM traffic.
	OpenAggregationLive bool `json:"open_aggregation_live"`
}

// AggregateExt is what stage 2b adds to a market's aggregate (contract evoswap-pools-interface P5).
type AggregateExt struct {
	// NewestSourceMs is the newest survivor's source time.
	NewestSourceMs uint64 `json:"newest_source_ms"`
	// ReportingPowerBps is the survivors' power over total bonded power, in basis points, rounded down.
	ReportingPowerBps uint32 `json:"reporting_power_bps"`
	// DispersionBps is max |survivor index - index| / index in basis points, rounded up.
	DispersionBps uint32 `json:"dispersion_bps"`
	// RoundSeq increases by one each time the market's (IndexPrice, TimestampMs) changes.
	RoundSeq uint64 `json:"round_seq"`
}

// AggregateSnapshot is the part of an aggregate whose change marks a new round.
type AggregateSnapshot struct {
	IndexPrice  sdk.Int `json:"index_price"`
	TimestampMs uint64  `json:"timestamp_ms"`
}

// AggregateLog is one PriceAggregated log (emitted from 0x1020 in the kind-4 synthetic receipt).
type AggregateLog struct {
	MarketID      uint64
	IndexPrice    sdk.Int
	MarkPrice     sdk.Int
	TimestampMs   uint64
	Sources       uint32
	DispersionBps uint32
	RoundSeq      uint64
}

// AggregateLogSink receives the aggregate logs of a block (implemented by the EVM keeper, wired at the plan).
type AggregateLogSink interface {
	EmitAggregateLogs(ctx sdk.Context, logs []AggregateLog)
}
