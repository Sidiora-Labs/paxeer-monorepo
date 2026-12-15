// Package sim replays ordered, unsigned inputs against the in-memory Paxeer venue.
package sim

import (
	"encoding/json"
	"fmt"
	"math/big"
	"strings"
	"time"

	tm "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	keeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	price "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/keeper"
	feed "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	pc "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/common"
	perps "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps"
	perpsabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps/abi"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/utils"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/store"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	staking "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/staking/types"
	receipt "github.com/Sidiora-Labs/Paxeer-X-Network/storage/ledger_db/receipt"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/holiman/uint256"
	dbm "github.com/tendermint/tm-db"
)

type Scenario struct {
	Accounts  map[string]string
	Markets   []uint64
	Depth     int
	Powers    []int64
	MaxOrders uint64
	NoRebates bool
	Blocks    []Block
}
type Block struct {
	Height, TimeMS   int64
	Calls            []Call
	Prices           []Price
	MaxAgeMS, SkewMS *uint64
}
type Price struct {
	Source                        int
	Market, TimestampMS, Sequence uint64
	Index, Mark                   string
}
type Call struct {
	Account, Op                                              string
	Market                                                   uint64
	Buy                                                      bool
	Type, TIF                                                uint8
	USD, Limit, Trigger, Bound, Leverage, TP, SL, Collateral string
	ReduceOnly                                               bool
	Deadline                                                 uint64
	Cloid, ID, Label                                         string
	Delay                                                    int
	Priority                                                 int
	Nonce                                                    *uint64
	GasUsed                                                  uint64
	GasPriceWei                                              string
}

// The receipt sink has a single writer per height. No ERC20 leg is dispatched.
type sink struct {
	types.EVMKeeper
	last *evmtypes.Receipt
}

func (s *sink) GetTransientReceipt(sdk.Context, common.Hash, uint64) (*evmtypes.Receipt, error) {
	if s.last == nil {
		return nil, receipt.ErrNotFound
	}
	return s.last, nil
}
func (s *sink) SetTransientReceipt(_ sdk.Context, _ common.Hash, r *evmtypes.Receipt) error {
	s.last = r
	return nil
}

type wiring struct {
	utils.Keepers
	k *keeper.Keeper
}

func (w wiring) PerpsK() *keeper.Keeper { return w.k }

type validators struct {
	key   sdk.StoreKey
	set   map[string]staking.Validator
	total sdk.Int
}

func (v validators) Validator(_ sdk.Context, a sdk.ValAddress) staking.ValidatorI {
	x, ok := v.set[string(a)]
	if !ok {
		return nil
	}
	return x
}
func (v validators) ValidatorsPowerStoreIterator(c sdk.Context) sdk.Iterator {
	return c.KVStore(v.key).Iterator(nil, nil)
}
func (v validators) MaxValidators(sdk.Context) uint32      { return uint32(len(v.set)) }
func (v validators) GetLastTotalPower(sdk.Context) sdk.Int { return v.total }

type venue struct {
	trace    *blockTrace
	ctx      sdk.Context
	key      sdk.StoreKey
	k        *keeper.Keeper
	pf       price.Keeper
	sink     *sink
	exec     pc.PrecompileExecutor
	abi      abi.ABI
	accounts map[string]common.Address
	feeders  []sdk.AccAddress
	markets  []uint64
	depth    int
}

func fixed(raw string, decimals int) (*big.Int, error) {
	if raw == "" {
		return new(big.Int), nil
	}
	whole, frac, dot := strings.Cut(raw, ".")
	if whole == "" || dot && frac == "" || len(frac) > decimals || len(whole) > 78 || strings.Trim(whole+frac, "0123456789") != "" {
		return nil, fmt.Errorf("invalid decimal %q", raw)
	}
	n, ok := new(big.Int).SetString(whole+frac+strings.Repeat("0", decimals-len(frac)), 10)
	if !ok || n.BitLen() > 256 {
		return nil, fmt.Errorf("uint256 overflow %q", raw)
	}
	return n, nil
}
func newVenue(s Scenario) (*venue, error) {
	if len(s.Blocks) == 0 || s.Depth < 0 {
		return nil, fmt.Errorf("need blocks and nonnegative depth")
	}
	db := dbm.NewMemDB()
	ms := store.NewCommitMultiStore(db)
	key, pfKey, valKey := sdk.NewKVStoreKey(types.StoreKey), sdk.NewKVStoreKey(feed.StoreKey), sdk.NewKVStoreKey("validators")
	for _, key := range []sdk.StoreKey{key, pfKey, valKey} {
		ms.MountStoreWithDB(key, sdk.StoreTypeIAVL, db)
	}
	if err := ms.LoadLatestVersion(); err != nil {
		return nil, err
	}
	ctx := sdk.NewContext(ms, tm.Header{Time: time.UnixMilli(s.Blocks[0].TimeMS).UTC(), Height: s.Blocks[0].Height}, false)
	v := &venue{ctx: ctx, key: key, sink: &sink{}, depth: s.Depth, markets: s.Markets}
	if len(v.markets) == 0 {
		v.markets = []uint64{0}
	}
	if len(s.Powers) == 0 {
		s.Powers = []int64{1}
	}
	vs := validators{valKey, map[string]staking.Validator{}, sdk.ZeroInt()}
	for i, p := range s.Powers {
		if p <= 0 {
			return nil, fmt.Errorf("invalid power")
		}
		addr := common.BigToAddress(big.NewInt(int64(i + 1)))
		op := sdk.ValAddress(addr.Bytes())
		vs.set[string(op)] = staking.Validator{OperatorAddress: op.String(), Status: staking.Bonded, Tokens: sdk.DefaultPowerReduction.MulRaw(p)}
		vs.total = vs.total.AddRaw(p)
		ctx.KVStore(valKey).Set(op, op)
		a := sdk.AccAddress(op)
		v.feeders = append(v.feeders, a)
		raw, err := json.Marshal(op)
		if err != nil {
			return nil, err
		}
		ctx.KVStore(pfKey).Set(feed.FeedAccountKey(a), raw)
	}
	v.pf = price.NewKeeper(pfKey, vs, nil, nil)
	if err := price.InitV6120(ctx, v.pf); err != nil {
		return nil, err
	}
	v.k = keeper.NewKeeper(key, v.sink, v.pf)
	if err := keeper.SeedV6120(ctx, *v.k); err != nil {
		return nil, err
	}
	for _, id := range v.markets {
		if _, err := v.k.GetMarket(ctx, id); err != nil {
			return nil, err
		}
	}
	params, err := v.k.GetParams(ctx)
	if err != nil {
		return nil, err
	}
	if s.NoRebates {
		params.RebateTiers = nil
	}
	if s.MaxOrders != 0 {
		params.MaxOpenOrdersPerAccount = s.MaxOrders
	}
	if err = v.k.UpdateParams(ctx, v.k.Authority(), params); err != nil {
		return nil, err
	}
	v.accounts = map[string]common.Address{"fees": v.k.FeesAccountAddress(), "insurance": v.k.InsuranceAccountAddress()}
	for name, amt := range s.Accounts {
		if name == "" || len(name) > 19 {
			return nil, fmt.Errorf("account name must have 1..19 bytes")
		}
		addr, ok := v.accounts[name]
		if !ok {
			addr = common.BytesToAddress(append([]byte{1}, name...))
			v.accounts[name] = addr
		}
		n, err := fixed(amt, 6)
		if err != nil {
			return nil, err
		}
		ctx.KVStore(key).Set(types.AccountKey(addr), types.Account{Address: addr, Collateral: *uint256.MustFromBig(n), Created: true}.Marshal())
	}
	pre, err := perps.NewPrecompile(wiring{k: v.k})
	if err != nil {
		return nil, err
	}
	v.exec = pre.GetExecutor()
	v.abi, err = perpsabi.ABI()
	return v, err
}

func (v *venue) midBlock(b Block) (int, error) {
	msgs := make([]feed.MsgSubmitPrices, len(v.feeders))
	for _, p := range b.Prices {
		if p.Source < 0 || p.Source >= len(msgs) {
			return 0, fmt.Errorf("unknown source %d", p.Source)
		}
		if p.TimestampMS == 0 {
			p.TimestampMS = uint64(b.TimeMS)
		}
		if p.Sequence == 0 {
			p.Sequence = uint64(b.Height)
		}
		if p.Index == "" {
			return 0, fmt.Errorf("missing price for market %d", p.Market)
		}
		if p.Mark == "" {
			p.Mark = p.Index
		}
		index, err := fixed(p.Index, 18)
		if err != nil {
			return 0, err
		}
		mark, err := fixed(p.Mark, 18)
		if err != nil {
			return 0, err
		}
		msg := &msgs[p.Source]
		msg.Feeder = v.feeders[p.Source].String()
		msg.Observations = append(msg.Observations, feed.Observation{MarketId: p.Market, Sequence: p.Sequence, SourceTimestampMs: p.TimestampMS, IndexPrice: index.String(), MarkPrice: mark.String()})
	}
	count := 0
	for i, m := range msgs {
		if len(m.Observations) == 0 {
			continue
		}
		if _, _, err := v.pf.SubmitPrices(v.ctx, m); err != nil {
			return 0, err
		}
		if v.trace != nil {
			raw, err := m.Marshal()
			if err != nil {
				return 0, err
			}
			v.trace.feeds = append(v.trace.feeds, submission{common.BytesToAddress(v.feeders[i]), raw})
		}
		count++
	}
	v.pf.Aggregate(v.ctx)
	return count, nil
}
