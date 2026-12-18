// Package markets keeps perps.markets and perps.fee_config in step with the
// perpetuals precompile: the seed migration writes the eighteen markets of the
// activation, and the startup refresh overwrites their chain-owned fields with
// the values the precompile serves at the latest height.
package markets

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"math/big"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/lib/pq"
	"github.com/prometheus/client_golang/prometheus"

	perpsabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps/abi"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/httpx"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/telemetry"
)

// Precompile is the address of the perpetuals precompile.
var Precompile = common.HexToAddress("0x0000000000000000000000000000000000001015")

const (
	// RetryInterval is the wait between failed refresh attempts.
	RetryInterval = 60 * time.Second
	// MaxMarkets bounds the totalMarkets() count a refresh accepts.
	MaxMarkets = 1024

	perps_markets_refresh_height         = "perps_markets_refresh_height"
	perps_markets_refresh_failures_total = "perps_markets_refresh_failures_total"
)

// ErrChainValue reports a precompile answer the refresh cannot store.
var ErrChainValue = errors.New("markets: invalid chain value")

// Market is one seeded row of perps.markets. MaxOpenInterest is the per-side
// cap in 18-decimal USD as a decimal string.
type Market struct {
	ID                   uint64
	Symbol               string
	Name                 string
	OracleSymbol         string
	SzDecimals           uint8
	PxDecimals           uint8
	MaxLeverage          uint64
	MaintenanceMarginBps uint64
	MaxOpenInterest      string
	Enabled              bool
}

// Seed is the content of migrations/0005_markets_seed.sql: the eighteen
// markets of contracts/perps-markets.md section 2, all with source seed.
var Seed = []Market{
	{0, "BTC", "Bitcoin", "BTC", 5, 1, 1000, 5, "500000000000000000000000000", true},
	{1, "ETH", "Ethereum", "ETH", 4, 2, 1000, 5, "500000000000000000000000000", true},
	{2, "SOL", "Solana", "SOL", 2, 3, 1000, 5, "50000000000000000000000000", true},
	{3, "AVAX", "Avalanche", "AVAX", 2, 3, 1000, 5, "50000000000000000000000000", true},
	{4, "LINK", "Chainlink", "LINK", 1, 3, 1000, 5, "20000000000000000000000000", true},
	{5, "TSLA", "Tesla", "TSLA", 3, 2, 1000, 5, "25000000000000000000000000", true},
	{6, "NVDA", "NVIDIA", "NVDA", 3, 2, 1000, 5, "25000000000000000000000000", true},
	{7, "NAS100", "Nasdaq 100", "NAS100", 4, 1, 1000, 5, "100000000000000000000000000", true},
	{8, "XAU", "Gold", "XAU", 4, 1, 1000, 5, "100000000000000000000000000", true},
	{9, "SPX500", "S&P 500", "SPX500", 4, 1, 1000, 5, "100000000000000000000000000", true},
	{10, "GOOGL", "Alphabet", "GOOGL", 3, 2, 1000, 5, "25000000000000000000000000", true},
	{11, "PAX", "Paxeer Network", "PAX", 0, 5, 1000, 5, "2000000000000000000000000", true},
	{12, "SID", "Sidiora Markets", "SID", 0, 5, 1000, 5, "2000000000000000000000000", true},
	{13, "HYPE", "Hyperliquid", "HYPE", 2, 3, 1000, 5, "50000000000000000000000000", true},
	{14, "XRP", "XRP", "XRP", 0, 4, 1000, 5, "50000000000000000000000000", true},
	{15, "ASTER", "Aster", "ASTER", 0, 5, 1000, 5, "2000000000000000000000000", true},
	{16, "TRUMP", "Trump", "TRUMP", 1, 3, 1000, 5, "2000000000000000000000000", true},
	{17, "BNB", "Binance Smart Chain", "BNB", 3, 2, 1000, 5, "50000000000000000000000000", true},
}

const (
	updateMarketSQL = `UPDATE perps.markets SET name = $2, max_leverage = $3, maintenance_margin_bps = $4, max_open_interest = $5, enabled = $6, source = 'chain', refreshed_block = $7,
oracle_symbol = $8, sz_decimals = $9, px_decimals = $10, tick_size = $11, lot_size = $12, tier_class = $13, impact_notional_usd = $14, oi_cap_usd = $15, funding_cap_ppm_per_hour = $16, listed_at = to_timestamp(NULLIF($17::bigint, 0)) WHERE market_id = $1`
	insertMarketSQL = `INSERT INTO perps.markets (market_id, name, max_leverage, maintenance_margin_bps, max_open_interest, enabled, source, refreshed_block, oracle_symbol, sz_decimals, px_decimals, tick_size, lot_size, tier_class, impact_notional_usd, oi_cap_usd, funding_cap_ppm_per_hour, listed_at, symbol)
VALUES ($1, $2, $3, $4, $5, $6, 'chain', $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, to_timestamp(NULLIF($17::bigint, 0)), $18)`
	upsertFeesSQL = `INSERT INTO perps.fee_config (id, taker_fee_ppm, maker_fee_ppm, liquidation_fee_ppm, insurance_share_ppm, refreshed_block) VALUES (1, $1, $2, $3, $4, $5)
ON CONFLICT (id) DO UPDATE SET taker_fee_ppm = EXCLUDED.taker_fee_ppm, maker_fee_ppm = EXCLUDED.maker_fee_ppm, liquidation_fee_ppm = EXCLUDED.liquidation_fee_ppm, insurance_share_ppm = EXCLUDED.insurance_share_ppm, refreshed_block = EXCLUDED.refreshed_block`
)

type chainMarket struct {
	id                   string
	name                 string
	symbol               string
	maxLeverage          string
	maintenanceMarginBps string
	maxOpenInterest      string
	enabled              bool
	config               marketConfig
	tiers                []marginTier
}

type marginTier struct {
	LowerBoundUsd  *big.Int
	MaxLeverage    *big.Int
	MaintenanceBps *big.Int
	DeductionUsd   *big.Int
}

type marketConfig struct {
	MarketId             *big.Int
	Symbol               string
	Name                 string
	OracleSymbol         string
	SzDecimals           uint8
	PxDecimals           uint8
	TickSize             *big.Int
	LotSize              *big.Int
	MaxLeverage          *big.Int
	TierClass            uint8
	ImpactNotionalUsd    *big.Int
	OiCapUsd             *big.Int
	FundingCapPpmPerHour *big.Int
	Enabled              bool
	ListedAt             uint64
}

type fees struct {
	takerFeePpm       string
	makerFeePpm       string
	liquidationFeePpm string
	insuranceSharePpm string
}

type caller struct {
	client *ethclient.Client
	abi    abi.ABI
	at     *big.Int
}

// Refresh reads totalMarkets(), getMarket(id), getMarketConfig(id),
// getMarginTiers(id) and getFees() from the precompile at the latest height,
// then writes the chain values, including market configuration and tiers, in
// one transaction. On any failure the stored rows are left unchanged.
func Refresh(ctx context.Context, db *sql.DB, client *ethclient.Client) error {
	_, err := refresh(ctx, db, client)
	return err
}

func refresh(ctx context.Context, db *sql.DB, client *ethclient.Client) (int64, error) {
	c, height, err := latest(ctx, client)
	if err != nil {
		return 0, err
	}
	out, err := c.call(ctx, "totalMarkets")
	if err != nil {
		return 0, err
	}
	count, err := field[*big.Int](out, 0, "totalMarkets")
	if err != nil {
		return 0, err
	}
	if !count.IsUint64() || count.Uint64() > MaxMarkets {
		return 0, fmt.Errorf("%w: totalMarkets %s above %d", ErrChainValue, count, MaxMarkets)
	}
	list := make([]chainMarket, 0, count.Uint64())
	for id := range count.Uint64() {
		m, err := c.market(ctx, id)
		if err != nil {
			return 0, err
		}
		m.config, err = c.getMarketConfig(ctx, id)
		if err != nil {
			return 0, err
		}
		if m.config.Symbol != m.symbol {
			return 0, fmt.Errorf("%w: getMarketConfig(%d) symbol %q differs from getMarket symbol %q", ErrChainValue, id, m.config.Symbol, m.symbol)
		}
		m.tiers, err = c.getMarginTiers(ctx, id)
		if err != nil {
			return 0, err
		}
		list = append(list, m)
	}
	f, err := c.fees(ctx)
	if err != nil {
		return 0, err
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("markets: begin: %w", err)
	}
	if err := writeMarkets(ctx, tx, list, height); err != nil {
		return 0, errors.Join(err, tx.Rollback())
	}
	if err := writeFees(ctx, tx, f, height); err != nil {
		return 0, errors.Join(err, tx.Rollback())
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("markets: commit: %w", err)
	}
	return height, nil
}

func Run(ctx context.Context, db *sql.DB, client *ethclient.Client, interval time.Duration, metrics *telemetry.Metrics) error {
	if interval <= 0 {
		return errors.New("markets: refresh interval must be positive")
	}
	height := prometheus.NewGauge(prometheus.GaugeOpts{
		Name: perps_markets_refresh_height,
		Help: "Block height of the last successful markets refresh.",
	})
	failures := prometheus.NewCounter(prometheus.CounterOpts{
		Name: perps_markets_refresh_failures_total,
		Help: "Failed markets refresh attempts.",
	})
	for _, collector := range []prometheus.Collector{height, failures} {
		if err := metrics.Register(collector); err != nil {
			return fmt.Errorf("markets: register metric: %w", err)
		}
	}
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		wait := interval
		block, err := refresh(ctx, db, client)
		if err != nil {
			failures.Inc()
			wait = RetryInterval
			if ctx.Err() == nil {
				slog.WarnContext(ctx, "markets: refresh failed", slog.Any("err", err), slog.Duration("retry_in", wait))
			}
		} else {
			height.Set(float64(block))
		}
		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
}

// FeeConfig reads getFees() from the precompile at the latest height and
// writes takerFeePpm, makerFeePpm, liquidationFeePpm and insuranceSharePpm
// into perps.fee_config row 1 with refreshed_block the height.
func FeeConfig(ctx context.Context, db *sql.DB, client *ethclient.Client) error {
	c, height, err := latest(ctx, client)
	if err != nil {
		return err
	}
	f, err := c.fees(ctx)
	if err != nil {
		return err
	}
	return writeFees(ctx, db, f, height)
}

func Check(db *sql.DB, maxAge time.Duration) httpx.Check {
	return func(ctx context.Context) error {
		if maxAge <= 0 {
			return errors.New("markets: maximum refresh age must be positive")
		}
		var block sql.NullInt64
		var refreshedAt sql.NullTime
		var complete bool
		if err := db.QueryRowContext(ctx, `SELECT m.refreshed_block, b.time, m.complete
FROM (SELECT MAX(refreshed_block) AS refreshed_block,
    COUNT(*) > 0 AND COUNT(*) = COUNT(*) FILTER (WHERE source = 'chain' AND refreshed_block IS NOT NULL)
    AND MIN(refreshed_block) = MAX(refreshed_block) AS complete FROM perps.markets) m
LEFT JOIN perps.blocks b ON b.number = m.refreshed_block`).Scan(&block, &refreshedAt, &complete); err != nil {
			return fmt.Errorf("markets: read refresh age: %w", err)
		}
		if !block.Valid {
			return errors.New("markets: no chain refresh")
		}
		if !complete {
			return errors.New("markets: incomplete chain refresh")
		}
		if !refreshedAt.Valid {
			return fmt.Errorf("markets: refresh block %d has not been indexed", block.Int64)
		}
		if age := time.Since(refreshedAt.Time); age > maxAge {
			return fmt.Errorf("markets: refresh block %d is %s old, maximum %s", block.Int64, age, maxAge)
		}
		return nil
	}
}

func latest(ctx context.Context, client *ethclient.Client) (*caller, int64, error) {
	a, err := perpsabi.ABI()
	if err != nil {
		return nil, 0, fmt.Errorf("markets: perps ABI: %w", err)
	}
	height, err := client.BlockNumber(ctx)
	if err != nil {
		return nil, 0, fmt.Errorf("markets: latest height: %w", err)
	}
	if height > math.MaxInt64 {
		return nil, 0, fmt.Errorf("%w: height %d above bigint", ErrChainValue, height)
	}
	return &caller{client: client, abi: a, at: new(big.Int).SetUint64(height)}, int64(height), nil
}

func (c *caller) call(ctx context.Context, method string, args ...any) ([]any, error) {
	input, err := c.abi.Pack(method, args...)
	if err != nil {
		return nil, fmt.Errorf("markets: pack %s: %w", method, err)
	}
	to := Precompile
	data, err := c.client.CallContract(ctx, ethereum.CallMsg{To: &to, Data: input}, c.at)
	if err != nil {
		return nil, fmt.Errorf("markets: call %s at %s: %w", method, c.at, err)
	}
	out, err := c.abi.Unpack(method, data)
	if err != nil {
		return nil, fmt.Errorf("%w: unpack %s: %v", ErrChainValue, method, err)
	}
	return out, nil
}

func (c *caller) market(ctx context.Context, id uint64) (chainMarket, error) {
	method := fmt.Sprintf("getMarket(%d)", id)
	out, err := c.call(ctx, "getMarket", new(big.Int).SetUint64(id))
	if err != nil {
		return chainMarket{}, err
	}
	name, err := text(out, 0, method)
	if err != nil {
		return chainMarket{}, err
	}
	symbol, err := text(out, 1, method)
	if err != nil {
		return chainMarket{}, err
	}
	if symbol == "" {
		return chainMarket{}, fmt.Errorf("%w: %s symbol is empty", ErrChainValue, method)
	}
	nums := make([]string, 3)
	for i := range nums {
		v, err := field[*big.Int](out, 2+i, method)
		if err != nil {
			return chainMarket{}, err
		}
		nums[i] = v.String()
	}
	enabled, err := field[bool](out, 5, method)
	if err != nil {
		return chainMarket{}, err
	}
	return chainMarket{
		id:                   new(big.Int).SetUint64(id).String(),
		name:                 name,
		symbol:               symbol,
		maxLeverage:          nums[0],
		maintenanceMarginBps: nums[1],
		maxOpenInterest:      nums[2],
		enabled:              enabled,
	}, nil
}

func (c *caller) getMarketConfig(ctx context.Context, id uint64) (marketConfig, error) {
	method := fmt.Sprintf("getMarketConfig(%d)", id)
	out, err := c.call(ctx, "getMarketConfig", new(big.Int).SetUint64(id))
	if err != nil {
		return marketConfig{}, err
	}
	var decoded struct{ Config marketConfig }
	if err := c.abi.Methods["getMarketConfig"].Outputs.Copy(&decoded, out); err != nil {
		return marketConfig{}, fmt.Errorf("%w: decode %s: %v", ErrChainValue, method, err)
	}
	config := decoded.Config
	for _, value := range []*big.Int{config.MarketId, config.TickSize, config.LotSize, config.MaxLeverage, config.ImpactNotionalUsd, config.OiCapUsd, config.FundingCapPpmPerHour} {
		if value == nil || value.Sign() < 0 || value.BitLen() > 256 {
			return marketConfig{}, fmt.Errorf("%w: %s has an invalid uint256", ErrChainValue, method)
		}
	}
	if !config.MarketId.IsUint64() || config.MarketId.Uint64() != id {
		return marketConfig{}, fmt.Errorf("%w: %s returned market id %s", ErrChainValue, method, config.MarketId)
	}
	for _, value := range []string{config.Symbol, config.Name, config.OracleSymbol} {
		if !utf8.ValidString(value) || strings.ContainsRune(value, 0) {
			return marketConfig{}, fmt.Errorf("%w: %s has unstorable text", ErrChainValue, method)
		}
	}
	if config.ListedAt > math.MaxInt64 {
		return marketConfig{}, fmt.Errorf("%w: %s listedAt %d above bigint", ErrChainValue, method, config.ListedAt)
	}
	return config, nil
}

func (c *caller) getMarginTiers(ctx context.Context, id uint64) ([]marginTier, error) {
	method := fmt.Sprintf("getMarginTiers(%d)", id)
	out, err := c.call(ctx, "getMarginTiers", new(big.Int).SetUint64(id))
	if err != nil {
		return nil, err
	}
	var decoded struct{ Tiers []marginTier }
	if err := c.abi.Methods["getMarginTiers"].Outputs.Copy(&decoded, out); err != nil {
		return nil, fmt.Errorf("%w: decode %s: %v", ErrChainValue, method, err)
	}
	if len(decoded.Tiers) > math.MaxInt16+1 {
		return nil, fmt.Errorf("%w: %s has %d tiers, above smallint index", ErrChainValue, method, len(decoded.Tiers))
	}
	for i, tier := range decoded.Tiers {
		for _, value := range []*big.Int{tier.LowerBoundUsd, tier.MaxLeverage, tier.MaintenanceBps, tier.DeductionUsd} {
			if value == nil || value.Sign() < 0 || value.BitLen() > 256 {
				return nil, fmt.Errorf("%w: %s tier %d has an invalid uint256", ErrChainValue, method, i)
			}
		}
	}
	return decoded.Tiers, nil
}

func (c *caller) fees(ctx context.Context) (fees, error) {
	out, err := c.call(ctx, "getFees")
	if err != nil {
		return fees{}, err
	}
	vals := make([]string, 4)
	for i := range vals {
		v, err := field[*big.Int](out, i, "getFees")
		if err != nil {
			return fees{}, err
		}
		vals[i] = v.String()
	}
	return fees{takerFeePpm: vals[0], makerFeePpm: vals[1], liquidationFeePpm: vals[2], insuranceSharePpm: vals[3]}, nil
}

func writeMarkets(ctx context.Context, tx *sql.Tx, list []chainMarket, height int64) error {
	for _, m := range list {
		config := m.config
		if config.ListedAt > math.MaxInt64 {
			return fmt.Errorf("%w: listing height %d above bigint", ErrChainValue, config.ListedAt)
		}
		args := []any{m.id, m.name, m.maxLeverage, m.maintenanceMarginBps, m.maxOpenInterest, m.enabled, height,
			config.OracleSymbol, config.SzDecimals, config.PxDecimals, config.TickSize.String(), config.LotSize.String(), config.TierClass,
			config.ImpactNotionalUsd.String(), config.OiCapUsd.String(), config.FundingCapPpmPerHour.String(), int64(config.ListedAt)}
		res, err := tx.ExecContext(ctx, updateMarketSQL, args...)
		if err != nil {
			return fmt.Errorf("markets: update market %s: %w", m.id, err)
		}
		n, err := res.RowsAffected()
		if err != nil {
			return fmt.Errorf("markets: update market %s: %w", m.id, err)
		}
		if n == 0 {
			if _, err := tx.ExecContext(ctx, insertMarketSQL, append(args, m.symbol)...); err != nil {
				return fmt.Errorf("markets: insert market %s: %w", m.id, err)
			}
		}
		if err := writeTiers(ctx, tx, m.id, m.tiers, height); err != nil {
			return fmt.Errorf("markets: write tiers for market %s: %w", m.id, err)
		}
	}
	return nil
}

// Tiers are numbered from zero. Trimming the old tail and upserting
// the new prefix touch disjoint keys, including when the list is empty.
const writeTiersSQL = `WITH trimmed AS (
 DELETE FROM perps.market_tiers WHERE market_id=$1 AND tier >= cardinality($2::numeric[])
)
INSERT INTO perps.market_tiers AS t
 (market_id,tier,lower_bound_usd,max_leverage,maintenance_bps,deduction_usd,refreshed_block)
SELECT $1,ord-1,lo,lev,bps,ded,$6
FROM unnest($2::numeric[],$3::numeric[],$4::numeric[],$5::numeric[])
 WITH ORDINALITY AS v(lo,lev,bps,ded,ord)
ON CONFLICT (market_id,tier) DO UPDATE SET
 lower_bound_usd=excluded.lower_bound_usd,max_leverage=excluded.max_leverage,
 maintenance_bps=excluded.maintenance_bps,deduction_usd=excluded.deduction_usd,
 refreshed_block=excluded.refreshed_block
WHERE (t.lower_bound_usd,t.max_leverage,t.maintenance_bps,t.deduction_usd,t.refreshed_block)
 IS DISTINCT FROM (excluded.lower_bound_usd,excluded.max_leverage,excluded.maintenance_bps,
                   excluded.deduction_usd,excluded.refreshed_block)`

func writeTiers(ctx context.Context, tx *sql.Tx, id string, tiers []marginTier, height int64) error {
	lo, lev := make([]string, len(tiers)), make([]string, len(tiers))
	bps, ded := make([]string, len(tiers)), make([]string, len(tiers))
	for i, t := range tiers {
		lo[i], lev[i] = t.LowerBoundUsd.String(), t.MaxLeverage.String()
		bps[i], ded[i] = t.MaintenanceBps.String(), t.DeductionUsd.String()
	}
	_, err := tx.ExecContext(ctx, writeTiersSQL, id, pq.Array(lo), pq.Array(lev), pq.Array(bps), pq.Array(ded), height)
	return err
}

type execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func writeFees(ctx context.Context, db execer, f fees, height int64) error {
	if _, err := db.ExecContext(ctx, upsertFeesSQL, f.takerFeePpm, f.makerFeePpm, f.liquidationFeePpm, f.insuranceSharePpm, height); err != nil {
		return fmt.Errorf("markets: write perps.fee_config: %w", err)
	}
	return nil
}

func field[T any](out []any, i int, method string) (T, error) {
	var zero T
	if i >= len(out) {
		return zero, fmt.Errorf("%w: %s has %d outputs, want output %d", ErrChainValue, method, len(out), i)
	}
	v, ok := out[i].(T)
	if !ok {
		return zero, fmt.Errorf("%w: %s output %d is %T, want %T", ErrChainValue, method, i, out[i], zero)
	}
	return v, nil
}

func text(out []any, i int, method string) (string, error) {
	s, err := field[string](out, i, method)
	if err != nil {
		return "", err
	}
	if !utf8.ValidString(s) || strings.ContainsRune(s, 0) {
		return "", fmt.Errorf("%w: %s output %d is not storable text", ErrChainValue, method, i)
	}
	return s, nil
}
