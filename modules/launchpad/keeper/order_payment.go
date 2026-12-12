package keeper

import (
	"errors"
	"math/big"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/launchpad/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/vm"
)

// OrderPayment binds a single non-permit order to its authenticated caller.
// It is passed explicitly through market creation, including LaunchChain.
// Nested EVM entries resolve their own payer and never inherit this binding.
type OrderPayment struct {
	NestedCaller
	Payer common.Address
}

// A token refusal has the same public error as a failed transferFrom.
// Execution aborts must still cross the outer EVM boundary unchanged.
func orderTransferError(err error) error {
	var abort vm.AbortError
	if errors.As(err, &abort) && abort.IsAbortError() {
		return abort
	}
	return types.ErrTransferFromFailed
}

// Transfer pays a registered pool or quote custody. Check both deltas so a
// fee cannot overcharge the payer or be covered by an unrelated prepayment.
// Any refusal unwinds the enclosing EVM call, including the token's writes.
func (p OrderPayment) Transfer(ctx sdk.Context, token, to common.Address, amount *big.Int) (sdk.Context, error) {
	if p.Payer == (common.Address{}) || p.Payer == to || amount.Sign() <= 0 {
		return ctx, types.ErrTransferFromFailed
	}
	balance := func(ctx sdk.Context, holder common.Address) (*big.Int, error) {
		data, err := p.StaticCall(ctx, launchpadAddress, token, erc20Call(erc20BalanceOf, addressWord(holder)))
		if err != nil {
			return nil, orderTransferError(err)
		}
		if len(data) != 32 {
			return nil, types.ErrTransferFromFailed
		}
		return new(big.Int).SetBytes(data), nil
	}
	paid, err := balance(ctx, p.Payer)
	if err != nil {
		return ctx, err
	}
	if paid.Cmp(amount) < 0 {
		return ctx, types.ErrTransferFromFailed
	}
	received, err := balance(ctx, to)
	if err != nil {
		return ctx, err
	}
	next, ret, err := p.Call(ctx, p.Payer, token, erc20Call(erc20Transfer, addressWord(to), amountWord(amount)))
	if err != nil {
		return ctx, orderTransferError(err)
	}
	if len(ret) != 32 || new(big.Int).SetBytes(ret).Cmp(common.Big1) != 0 {
		return ctx, types.ErrTransferFromFailed
	}
	remaining, err := balance(next, p.Payer)
	if err != nil {
		return ctx, err
	}
	final, err := balance(next, to)
	if err != nil {
		return ctx, err
	}
	if paid.Sub(paid, remaining).Cmp(amount) != 0 || final.Sub(final, received).Cmp(amount) != 0 {
		return ctx, types.ErrTransferFromFailed
	}
	return next, nil
}

func (k *Keeper) receiveOrder(ctx sdk.Context, payment OrderPayment, user common.Address, ledger QuoteLedger, amount sdk.Int) (sdk.Context, sdk.Int, error) {
	if user != payment.Payer {
		return ctx, sdk.Int{}, types.ErrUnauthorized
	}
	switch ledger.kind {
	case ledgerTreasuryHeld:
		// No fee field in createMarket or launchChain. Pin the G2 tariff
		// rather than letting a parameter change increase an implicit debit.
		if !amount.Equal(sdk.NewInt(1_000_000)) {
			return ctx, sdk.Int{}, types.ErrInvalidConfiguration
		}
	case ledgerHeldQuote:
	default:
		return ctx, sdk.Int{}, types.ErrInvalidParams
	}
	token := k.quoteToken(ctx)
	key, err := ledger.key(token)
	if err != nil {
		return ctx, sdk.Int{}, err
	}
	next, err := payment.Transfer(ctx, token, k.ModuleEVMAddress(ctx), amount.BigInt())
	if err != nil {
		return ctx, sdk.Int{}, err
	}
	if err = k.addLedgerAmount(next, key, amount); err != nil {
		return ctx, sdk.Int{}, err
	}
	return next, amount, nil
}
