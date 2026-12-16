package sequencer

import (
	"fmt"
	"net/url"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	evmrpc "github.com/Sidiora-Labs/Paxeer-X-Network/rpc"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
)

// ReplayPriceLane preserves the signed batch order and transaction positions.
// The remaining suffix is executed by the follower's selected execution engine.
func ReplayPriceLane(a *app.App, ctx sdk.Context, txs [][]byte, typed []sdk.Tx, first int) ([]*abci.ExecTxResult, int, []abci.Event, error) {
	return a.ExecuteOpenPriceLane(ctx, txs, typed, first)
}

// NewFollowerReceiptOption selects HTTP receipt forwarding for a configured
// follower. The RPC consumer verifies the forwarded JSON against its receipt.
func NewFollowerReceiptOption(cfg Config) (evmrpc.SequencerReceiptOption, bool) {
	if cfg.Enable || cfg.ReceiptForwardURL == "" {
		return evmrpc.SequencerReceiptOption{}, false
	}
	forwardURL, err := url.Parse(cfg.ReceiptForwardURL)
	if err != nil {
		panic(fmt.Errorf("%w: %s: %v", ErrConfigValue, flagReceiptForwardURL, err))
	}
	if (forwardURL.Scheme != "http" && forwardURL.Scheme != "https") || forwardURL.Host == "" {
		panic(fmt.Errorf("%w: %s must be an http or https URL with a host", ErrConfigValue, flagReceiptForwardURL))
	}
	return evmrpc.SequencerReceiptOption{ForwardURL: forwardURL}, true
}
