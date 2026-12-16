package sequencer

import (
	"errors"
	"fmt"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	sdkerrors "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/errors"
)

var ErrPriceLaneClosed = errors.New("sequencer: price lane is closed")

type openOracleHost interface {
	IsOpenAggregationLive(sdk.Context) bool
	OpenBlockOracle(sdk.Context)
}

// PriceLane partitions a pending snapshot without changing order within either
// lane. Eligibility, signatures and the per-validator limit are checked by
// normal transaction admission, not by this structural classification.
func PriceLane(decode sdk.TxDecoder, pending [][]byte) (prices, rest [][]byte) {
	for _, raw := range pending {
		tx, err := decode(raw)
		if err == nil && tx != nil && pricefeedtypes.IsSubmissionTx(tx) {
			prices = append(prices, raw)
		} else {
			rest = append(rest, raw)
		}
	}
	return prices, rest
}

func (s *sequential) openOracle(host Host) (err error) {
	oracle, ok := host.(openOracleHost)
	if !ok || !oracle.IsOpenAggregationLive(s.open.ctx) {
		return nil
	}
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("%w: open oracle: %v", ErrBeginBlock, r)
		}
	}()
	ctx, write := s.open.ctx.CacheContext()
	ctx = ctx.WithEventManager(sdk.NewEventManager())
	oracle.OpenBlockOracle(ctx)
	write()
	// An oracle refresh changes the snapshot even when no transaction was
	// appended since the previous read of the open layer.
	s.open.layers.frozenAt = -1
	s.open.beginBlockEvents = append(s.open.beginBlockEvents, ctx.EventManager().ABCIEvents()...)
	return nil
}

func priceLaneExecutor(exec Executor) *sequential {
	if floor, ok := exec.(*FeeFloor); ok {
		exec = floor.Executor
	}
	return baseSequential(exec)
}

// FinishPriceLane seals the leading submission prefix and refreshes the oracle.
// Callers serialize admission across the prefix and this boundary.
func FinishPriceLane(exec Executor) error {
	s := priceLaneExecutor(exec)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.fenced {
		return ErrLeaseFenced
	}
	if s.open == nil {
		return ErrLayerNotOpen
	}
	return s.finishPriceLaneLocked()
}

func (s *sequential) finishPriceLaneLocked() error {
	if !s.open.priceLaneLive || s.open.priceLaneDone {
		return nil
	}
	for _, raw := range s.open.txs {
		tx, err := s.host.GetTxConfig().TxDecoder()(raw)
		if err != nil || !pricefeedtypes.IsSubmissionTx(tx) {
			return ErrPriceLaneClosed
		}
	}
	if err := s.openOracle(s.host); err != nil {
		return err
	}
	s.open.priceLaneDone = true
	if s.micro != nil {
		s.micro.maxCount = s.microCount
	}
	return nil
}

func priceLanePending(exec Executor) bool {
	s := priceLaneExecutor(exec)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.open == nil || s.open.priceLaneDone {
		return false
	}
	return s.open.priceLaneLive
}

// priceLaneHost applies the boundary for direct admission and WAL replay as
// well as consensus admission. Delivery already holds the executor lock.
type priceLaneHost struct {
	Host
	seq *sequential
}

func (s *sequential) extendsClosedPriceLane(tx sdk.Tx) bool {
	if !s.open.priceLaneDone || !pricefeedtypes.IsSubmissionTx(tx) {
		return false
	}
	for _, raw := range s.open.txs {
		prior, err := s.host.GetTxConfig().TxDecoder()(raw)
		if err != nil || !pricefeedtypes.IsSubmissionTx(prior) {
			return false
		}
	}
	return true
}

func closedPriceLaneResult() abci.ResponseDeliverTx {
	return abci.ResponseDeliverTx{Code: sdkerrors.ErrInvalidRequest.ABCICode(), Codespace: sdkerrors.ErrInvalidRequest.Codespace(), Log: ErrPriceLaneClosed.Error()}
}

func (h *priceLaneHost) IsOpenAggregationLive(ctx sdk.Context) bool {
	oracle, ok := h.Host.(openOracleHost)
	return ok && oracle.IsOpenAggregationLive(ctx)
}

func (h *priceLaneHost) OpenBlockOracle(ctx sdk.Context) {
	if oracle, ok := h.Host.(openOracleHost); ok {
		oracle.OpenBlockOracle(ctx)
	}
}

func (h *priceLaneHost) DeliverTx(ctx sdk.Context, req abci.RequestDeliverTxV2, tx sdk.Tx, checksum [32]byte) abci.ResponseDeliverTx {
	if !h.seq.open.priceLaneLive {
		return h.Host.DeliverTx(ctx, req, tx, checksum)
	}
	// A late submission cannot extend the prefix followers identify as Open.
	if h.seq.extendsClosedPriceLane(tx) {
		return closedPriceLaneResult()
	}
	if !pricefeedtypes.IsSubmissionTx(tx) {
		if err := h.seq.finishPriceLaneLocked(); err != nil {
			panic(err)
		}
	}
	return h.Host.DeliverTx(ctx, req, tx, checksum)
}

type priceLaneBatchHost struct {
	BatchHost
	seq *sequential
}

func (h *priceLaneBatchHost) DeliverTxBatch(ctx sdk.Context, req sdk.DeliverTxBatchRequest) sdk.DeliverTxBatchResponse {
	if !h.seq.open.priceLaneLive {
		return h.BatchHost.DeliverTxBatch(ctx, req)
	}
	if len(req.TxEntries) > 0 && h.seq.extendsClosedPriceLane(req.TxEntries[0].SdkTx) {
		results := make([]*sdk.DeliverTxResult, len(req.TxEntries))
		for i := range results {
			results[i] = &sdk.DeliverTxResult{Response: closedPriceLaneResult()}
		}
		return sdk.DeliverTxBatchResponse{Results: results}
	}
	if len(req.TxEntries) > 0 && !pricefeedtypes.IsSubmissionTx(req.TxEntries[0].SdkTx) {
		if err := h.seq.finishPriceLaneLocked(); err != nil {
			panic(err)
		}
	}
	return h.BatchHost.DeliverTxBatch(ctx, req)
}
