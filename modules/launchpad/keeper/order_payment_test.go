package keeper_test

import (
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/launchpad/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/launchpad/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/stretchr/testify/require"
)

func TestOrderPaymentBinding(t *testing.T) {
	c := newCustodyEnv(t)
	other := address("unrelated holder")
	ledger := keeper.HeldQuoteLedger(address("pool"))
	payment := keeper.OrderPayment{NestedCaller: c.caller, Payer: other}
	_, _, err := c.k.PullQuote(c.ctx, payment, c.holder, ledger, sdk.NewInt(1))
	require.ErrorIs(t, err, types.ErrUnauthorized)
	payment.Payer = c.holder
	_, _, err = c.k.PullQuote(c.ctx, payment, c.holder, keeper.FeeHeldLedger(other), sdk.NewInt(1))
	require.ErrorIs(t, err, types.ErrInvalidParams)
	require.Equal(t, usdlSupply, c.balanceOf(c.holder))
	require.Zero(t, c.ledger(ledger))
	_, received, err := c.k.PullQuote(c.ctx, payment, c.holder, ledger, sdk.NewInt(123))
	require.NoError(t, err)
	require.Equal(t, sdk.NewInt(123), received)
	require.Equal(t, int64(123), c.ledger(ledger))
	require.Equal(t, int64(123), c.balanceOf(c.custody))
	require.Equal(t, usdlSupply-123, c.balanceOf(c.holder))
}
