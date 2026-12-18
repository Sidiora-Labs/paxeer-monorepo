package sender

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
)

const usdl = "0x85FcD13735F4309833A503EE804ea32395851479"

func (p *pilot) setup(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	h, err := headAt(ctx, p.rpc, "latest")
	if err != nil {
		return err
	}
	n := new(big.Int).SetUint64(uint64(h.Number))
	account, err := readAt[c.GetAccountResult](ctx, p.rpc, n, c.GetAccountArgs{Account: p.owner})
	if err != nil {
		return err
	}
	a := account.State
	if a.OpenOrderCount.Sign() != 0 || a.PositionCount.Sign() != 0 {
		return errors.New("setup requires no orders or positions")
	}
	if a.Collateral.Sign() != 0 {
		return errors.New("collateral already present")
	}
	token, venue := common.HexToAddress(usdl), common.HexToAddress(c.Perps)
	data := append(common.FromHex("0x70a08231"), common.LeftPadBytes(p.owner.Bytes(), 32)...)
	raw, err := retryRead(ctx, func() ([]byte, error) { return p.rpc.CallContract(ctx, ethereum.CallMsg{To: &token, Data: data}, n) })
	if err != nil || len(raw) != 32 {
		return fmt.Errorf("USDL balance unavailable: %v", err)
	}
	native, err := retryRead(ctx, func() (*big.Int, error) { return p.rpc.BalanceAt(ctx, p.owner, n) })
	if err != nil {
		return err
	}
	balance := new(big.Int).SetBytes(raw)
	fmt.Printf("setup height=%d USDL_micro=%s native_wei=%s\n", h.Number, balance, native)
	amount, err := c.Collateral(dollars(p.cfg.CapitalUSD), true)
	if err != nil {
		return err
	}
	if balance.Cmp(amount) < 0 {
		return errors.New("short USDL balance")
	}
	fee, err := retryRead(ctx, func() (*big.Int, error) { return p.rpc.SuggestGasPrice(ctx) })
	if err != nil {
		return err
	}
	if fee.Sign() <= 0 || !fee.IsUint64() || fee.Uint64() > p.cfg.MaxWei {
		return ErrBudget
	}
	if native.Cmp(new(big.Int).Mul(fee, new(big.Int).SetUint64(2*p.cfg.MaxGas))) < 0 {
		return errors.New("short native balance")
	}
	nonce, err := retryRead(ctx, func() (uint64, error) { return p.rpc.NonceAt(ctx, p.owner, n) })
	if err != nil {
		return err
	}
	approve := append(common.FromHex("0x095ea7b3"), common.LeftPadBytes(venue.Bytes(), 32)...)
	approve = append(approve, amount.FillBytes(make([]byte, 32))...)
	deposit, err := c.Venue.EncodeCall(c.DepositArgs{Token: token, Amount: amount})
	if err != nil {
		return err
	}
	// Deposit simulation depends on the allowance committed by the first call.
	for i, call := range []ethereum.CallMsg{{To: &token, Data: approve}, {To: &venue, Data: deposit}} {
		call.From, call.Gas, call.GasPrice = p.owner, p.cfg.MaxGas, fee
		result, err := retryRead(ctx, func() ([]byte, error) { return p.rpc.CallContract(ctx, call, nil) })
		if err != nil {
			return fmt.Errorf("setup simulation %d: %w", i, err)
		}
		if i == 0 && (len(result) != 32 || new(big.Int).SetBytes(result).Cmp(big.NewInt(1)) != 0) {
			return errors.New("approval simulated false")
		}
		current, err := retryRead(ctx, func() (uint64, error) { return p.rpc.NonceAt(ctx, p.owner, nil) })
		if err != nil || current != nonce {
			return errors.New("setup nonce changed")
		}
		tx, err := types.SignTx(types.NewTransaction(nonce, *call.To, new(big.Int), call.Gas, fee, call.Data), types.LatestSignerForChainID(big.NewInt(125)), p.key)
		if err != nil {
			return err
		}
		fmt.Printf("setup simulated step=%d nonce=%d hash=%s\n", i+1, nonce, tx.Hash())
		for retry := 0; ; retry++ {
			err = p.rpc.SendTransaction(ctx, tx)
			if !blockClosed(err) || retry == 3 {
				break
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(100 * time.Millisecond):
			}
		}
		if err != nil {
			return err
		}
		for {
			r, err := retryRead(ctx, func() (*types.Receipt, error) { return p.rpc.TransactionReceipt(ctx, tx.Hash()) })
			if errors.Is(err, ethereum.NotFound) {
				time.Sleep(100 * time.Millisecond)
				continue
			}
			if err != nil {
				return err
			}
			if r.TxHash != tx.Hash() || r.BlockNumber == nil || r.Status != 1 {
				return errors.New("setup receipt failure")
			}
			block, err := headAt(ctx, p.rpc, hexutil.EncodeBig(r.BlockNumber))
			if err != nil || block.Hash != r.BlockHash {
				return errors.New("noncanonical setup receipt")
			}
			fmt.Printf("setup committed step=%d block=%d gas=%d\n", i+1, r.BlockNumber, r.GasUsed)
			break
		}
		nonce++
	}
	verified, err := readAt[c.GetAccountResult](ctx, p.rpc, nil, c.GetAccountArgs{Account: p.owner})
	if err != nil {
		return err
	}
	if verified.State.Collateral.Cmp(amount) != 0 {
		return errors.New("deposit verification failed")
	}
	committed, err := retryRead(ctx, func() (uint64, error) { return p.rpc.NonceAt(ctx, p.owner, nil) })
	if err != nil || committed != nonce {
		return errors.New("setup nonce unverified")
	}
	fmt.Printf("verified collateral_USDL=%d ENROLL_NONCE=%d\n", p.cfg.CapitalUSD, committed)
	return nil
}
