package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/lib/pq"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/bigint"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/decode"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/pnl"
)

const (
	stopLimitOrder  = "stop_limit"
	limitOrder      = "limit"
	projectionError = "project %s: %w"
	positionPrefix  = "position "
	orderPrefix     = "order "
	cancelledStatus = "cancelled"
	expiredStatus   = "expired"
)

// ErrNotProjected reports a fact row naming an order, position or spot order
// that has no projection row and no stored projection seed, or a fact row
// that is not stored.
var ErrNotProjected = errors.New("store: projection row missing")

// USDL is the collateral token of the perps venue (contracts/perps.md
// section 2), the token column of perps.account_margin.
var USDL = common.HexToAddress("0x85FcD13735F4309833A503EE804ea32395851479")

// usdlToUSD converts 6-decimal USDL units to 18-decimal USD
// (contracts/perps.md section 2).
const usdlToUSD = "1000000000000"

// Spot fact tables whose rows feed perps.spot_token_seen and perps.spot_orders.
const (
	spotSwapsTable      = "spot_swaps"
	spotOrderTable      = "spot_order_events"
	spotRegistryTable   = "spot_token_registry"
	endBlockReceiptKind = decode.ReceiptPerpsEndBlock
)

// Spot order kinds and their event kind prefixes, longest first.
var spotKinds = []struct{ prefix, kind string }{
	{"stop_limit_", stopLimitOrder},
	{"stop_loss_", "stop_loss"},
	{"limit_", limitOrder},
}

// Spot order types of the source enumeration (IPECOROrders.OrderType).
const (
	spotLimitBuy      = 0
	spotLimitSell     = 1
	spotStopLimitBuy  = 3
	spotStopLimitSell = 4
)

// Project folds the decoded fact rows of one block into the projection tables
// of schema perps (contracts/data-services.md section 2). WriteBlock calls it in
// the block transaction after the block row and the fact rows are inserted,
// with only the rows that write inserted, so a block written twice folds once.
// positions_current, orders and spot_orders follow their events in row order;
// account_margin, user_stats, user_pnl_daily and market_stats_rolling are
// recomputed from the stored facts for every key the rows touch. Market stats
// are also refreshed as fills cross any rolling-window boundary, and
// keeper_cycles and spot_token_seen are written from the rows of the block,
// and perps.leaderboard refolds touched and expired accounts and ranks each
// window as of the block time
// (contracts/data-services.md section 18).
func Project(ctx context.Context, tx *sql.Tx, rows []decode.Row) error {
	_, err := project(ctx, tx, rows)
	if err != nil {
		return err
	}
	if err := FoldSpotBoard(ctx, tx, rows); err != nil {
		return err
	}
	var at time.Time
	if len(rows) != 0 {
		at = rows[0].Common().BlockTime
	} else {
		err := tx.QueryRowContext(ctx, `SELECT time FROM perps.blocks ORDER BY number DESC LIMIT 1`).Scan(&at)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("store: leaderboard head time: %w", err)
		}
	}
	var accounts set[common.Address]
	for _, row := range rows {
		switch row.(type) {
		case decode.PositionOpenedRow, decode.PositionClosedRow, decode.TradeSettledRow,
			decode.LiquidationRow, decode.ADLExecutedRow:
			accounts.add(row.Common().Account)
		}
	}
	expired, err := expiredLeaderboardAccounts(ctx, tx, at)
	if err != nil {
		return err
	}
	for _, account := range expired {
		accounts.add(account)
	}
	if len(accounts.list) == 0 {
		return nil
	}
	return rebuildLeaderboard(ctx, tx, at, accounts.list...)
}

func expiredLeaderboardAccounts(ctx context.Context, tx *sql.Tx, at time.Time) (result0 []common.Address, resultErr error) {
	rows, err := tx.QueryContext(ctx, `WITH previous AS (
    SELECT time FROM perps.blocks ORDER BY number DESC OFFSET 1 LIMIT 1
), windows ("window", span) AS (
    VALUES ('7d', interval '168 hours'), ('30d', interval '720 hours')
)
SELECT DISTINCT b.account
FROM windows w
CROSS JOIN LATERAL (
    SELECT account FROM perps.position_events
    WHERE kind = 'closed' AND block_time <= $1::timestamptz - w.span
      AND block_time > coalesce((SELECT time FROM previous), '-infinity'::timestamptz) - w.span
    UNION ALL
    SELECT account FROM perps.trade_settlements
    WHERE block_time <= $1::timestamptz - w.span
      AND block_time > coalesce((SELECT time FROM previous), '-infinity'::timestamptz) - w.span
) expired
JOIN perps.leaderboard b ON b."window" = w."window" AND b.account = expired.account
ORDER BY b.account`, at.UTC())
	if err != nil {
		return nil, fmt.Errorf("store: select expired leaderboard accounts: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); resultErr == nil {
			resultErr = closeErr
		}
	}()
	var accounts []common.Address
	for rows.Next() {
		var account []byte
		if err := rows.Scan(&account); err != nil {
			return nil, fmt.Errorf("store: scan expired leaderboard account: %w", err)
		}
		accounts = append(accounts, common.BytesToAddress(account))
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("store: read expired leaderboard accounts: %w", err)
	}
	return accounts, nil
}

const leaderboardUpsertSQL = `WITH closes AS (
    SELECT c.account, c.realized_pnl, c.is_full_close, c.block_time,
        (SELECT o.block_time FROM perps.position_events o
         WHERE o.kind = 'opened' AND o.position_id = c.position_id
           AND (o.block, o.tx_index, o.log_index, o.sub) < (c.block, c.tx_index, c.log_index, c.sub)
         ORDER BY o.block DESC, o.tx_index DESC, o.log_index DESC, o.sub DESC LIMIT 1) AS opened_time
    FROM perps.position_events c
    WHERE c.account = ANY($4::bytea[]) AND c.kind = 'closed' AND c.block_time <= $3 AND ($2::timestamptz IS NULL OR c.block_time > $2)
), close_stats AS (
    SELECT account, sum(realized_pnl) AS realized_pnl,
        count(*) FILTER (WHERE realized_pnl > 0) AS wins,
        count(*) FILTER (WHERE realized_pnl < 0) AS losses,
        coalesce(floor(avg(extract(epoch FROM block_time - opened_time))
            FILTER (WHERE is_full_close AND opened_time IS NOT NULL)), 0)::bigint AS avg_hold
    FROM closes GROUP BY account
), settle_stats AS (
    SELECT account, sum(size_usd) AS volume, count(*) AS trades
    FROM perps.trade_settlements
    WHERE account = ANY($4::bytea[]) AND block_time <= $3 AND ($2::timestamptz IS NULL OR block_time > $2)
    GROUP BY account
), accounts AS (
    SELECT account FROM close_stats UNION SELECT account FROM settle_stats
), open_positions AS (
    SELECT account, count(*) AS open_count FROM perps.positions_current WHERE account = ANY($4::bytea[]) AND status = 'open' GROUP BY account
), ranked AS (
    SELECT a.account, coalesce(c.realized_pnl, 0) AS realized_pnl, coalesce(s.volume, 0) AS volume,
        coalesce(s.trades, 0) AS trades,
        CASE WHEN coalesce(c.wins, 0) + coalesce(c.losses, 0) = 0 THEN 0
             ELSE round(c.wins * 100::numeric / (c.wins + c.losses), 4) END AS win_rate,
        coalesce(c.avg_hold, 0) AS avg_hold, coalesce(p.open_count, 0) AS open_count
    FROM accounts a
    LEFT JOIN close_stats c ON c.account = a.account
    LEFT JOIN settle_stats s ON s.account = a.account
    LEFT JOIN open_positions p ON p.account = a.account
), removed AS (
    DELETE FROM perps.leaderboard b
    WHERE b."window" = $1 AND b.account = ANY($4::bytea[])
        AND NOT EXISTS (SELECT 1 FROM ranked r WHERE r.account = b.account)
)
INSERT INTO perps.leaderboard ("window", rank, account, realized_pnl, volume_usd, trades_count, win_rate, avg_hold_time_seconds, open_positions)
SELECT $1, coalesce((SELECT max(rank) FROM perps.leaderboard WHERE "window" = $1), 0)
    + row_number() OVER (ORDER BY realized_pnl DESC, account), account, realized_pnl, volume, trades, win_rate, avg_hold, open_count
FROM ranked
ON CONFLICT ("window", account) DO UPDATE SET
    realized_pnl = EXCLUDED.realized_pnl, volume_usd = EXCLUDED.volume_usd,
    trades_count = EXCLUDED.trades_count, win_rate = EXCLUDED.win_rate,
    avg_hold_time_seconds = EXCLUDED.avg_hold_time_seconds, open_positions = EXCLUDED.open_positions`

const leaderboardRanksSQL = `WITH ranked AS (
    SELECT account, row_number() OVER (ORDER BY realized_pnl DESC, account) AS rank
    FROM perps.leaderboard WHERE "window" = $1
)
UPDATE perps.leaderboard b SET rank = %s
FROM ranked r WHERE b."window" = $1 AND b.account = r.account AND b.rank <> r.rank`

// rebuildLeaderboard refolds the supplied accounts and ranks each window as of
// at. With no accounts, Rebuild uses the full venue rebuild after replay.
func rebuildLeaderboard(ctx context.Context, tx *sql.Tx, at time.Time, accounts ...common.Address) error {
	if len(accounts) == 0 {
		if err := (pnl.Leaderboard{}).Rebuild(ctx, tx, at); err != nil {
			return fmt.Errorf("store: project leaderboard: %w", err)
		}
		return nil
	}
	keys := make(pq.ByteaArray, len(accounts))
	for i, account := range accounts {
		keys[i] = account.Bytes()
	}
	for _, w := range []struct {
		name pnl.Window
		span time.Duration
	}{{pnl.WindowAll, 0}, {pnl.Window30d, 30 * 24 * time.Hour}, {pnl.Window7d, 7 * 24 * time.Hour}} {
		var since sql.NullTime
		if w.span > 0 {
			since = sql.NullTime{Time: at.Add(-w.span), Valid: true}
		}
		if _, err := tx.ExecContext(ctx, leaderboardUpsertSQL, string(w.name), since, at, keys); err != nil {
			return fmt.Errorf("store: project leaderboard %s: %w", w.name, err)
		}
		// Move changing ranks above the occupied range before assigning their
		// final values: (window, rank) is an immediate unique primary key.
		for _, rank := range []string{`b.rank + (SELECT max(rank) FROM perps.leaderboard WHERE "window" = $1)`, "r.rank"} {
			if _, err := tx.ExecContext(ctx, fmt.Sprintf(leaderboardRanksSQL, rank), string(w.name)); err != nil {
				return fmt.Errorf("store: rank leaderboard %s: %w", w.name, err)
			}
		}
	}
	return nil
}

// project folds the rows of one block into every projection but
// perps.leaderboard and reports whether the block changes the leaderboard.
func project(ctx context.Context, tx *sql.Tx, rows []decode.Row) (result0 bool, resultErr error) {
	var first decode.Fact
	if len(rows) != 0 {
		first = rows[0].Common()
	} else {
		err := tx.QueryRowContext(ctx, `SELECT number, time FROM perps.blocks ORDER BY number DESC LIMIT 1`).Scan(&first.Block, &first.BlockTime)
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		if err != nil {
			return false, fmt.Errorf("store: project empty block: %w", err)
		}
	}
	board := false
	var (
		margin  set[common.Address]
		stats   set[common.Address]
		daily   set[accountDay]
		markets set[string]
		cycle   keeperCycle
	)
	for _, row := range rows {
		f := row.Common()
		if f.Block != first.Block {
			return false, fmt.Errorf("store: Project rows span blocks %d and %d", first.Block, f.Block)
		}
		if err := projectPosition(ctx, tx, row); err != nil {
			return false, err
		}
		if err := projectOrder(ctx, tx, row); err != nil {
			return false, err
		}
		switch row.Table() {
		case spotOrderTable:
			if err := projectSpotOrder(ctx, tx, f); err != nil {
				return false, err
			}
			if err := projectSpotTokens(ctx, tx, spotOrderTable, f); err != nil {
				return false, err
			}
		case spotSwapsTable, spotRegistryTable:
			if err := projectSpotTokens(ctx, tx, row.Table(), f); err != nil {
				return false, err
			}
		}
		endBlock := f.ReceiptKind == endBlockReceiptKind
		cycle.seen = cycle.seen || endBlock
		switch r := row.(type) {
		case decode.CollateralDepositedRow, decode.CollateralWithdrawnRow, decode.CollateralTransferredRow,
			decode.PositionModifiedRow:
			margin.add(f.Account)
		case decode.ADLExecutedRow:
			margin.add(f.Account)
			board = true
		case decode.PositionOpenedRow:
			margin.add(f.Account)
			board = true
		case decode.PositionClosedRow:
			margin.add(f.Account)
			stats.add(f.Account)
			board = true
		case decode.PositionFundingAppliedRow, decode.FeeCollectedRow:
			margin.add(f.Account)
			stats.add(f.Account)
		case decode.LiquidationRow:
			margin.add(f.Account)
			stats.add(f.Account)
			board = true
			if endBlock {
				cycle.liquidations++
			}
		case decode.TradeSettledRow:
			margin.add(f.Account)
			board = true
			stats.add(f.Account)
			daily.add(accountDay{f.Account, f.BlockTime.UTC().Truncate(24 * time.Hour)})
		case decode.FillRow:
			markets.add(r.MarketID)
		case decode.OpenInterestChangedRow:
			markets.add(r.MarketID)
		case decode.MarkPriceUpdatedRow:
			if endBlock {
				cycle.markets++
			}
		case decode.OrderExecutedRow:
			if endBlock {
				cycle.orders++
			}
		}
	}
	for _, a := range margin.list {
		if err := projectMargin(ctx, tx, a, first.Block); err != nil {
			return false, err
		}
	}
	for _, a := range stats.list {
		if err := projectStats(ctx, tx, a, first.Block); err != nil {
			return false, err
		}
	}
	for _, d := range daily.list {
		if _, err := pnl.RebuildDaily(ctx, tx, d.account, d.day); err != nil {
			return false, fmt.Errorf("store: project daily %s %s: %w", d.account.Hex(), d.day.Format(time.DateOnly), err)
		}
	}
	expired, err := tx.QueryContext(ctx, staleMarketStatsSQL, first.BlockTime.UTC())
	if err != nil {
		return false, fmt.Errorf("store: select stale market stats: %w", err)
	}
	defer func() {
		if closeErr := expired.Close(); resultErr == nil {
			resultErr = closeErr
		}
	}()
	for expired.Next() {
		var market string
		if err := expired.Scan(&market); err != nil {
			return false, fmt.Errorf("store: scan stale market stats: %w", err)
		}
		markets.add(market)
	}
	if err := expired.Err(); err != nil {
		return false, fmt.Errorf("store: read stale market stats: %w", err)
	}
	if err := expired.Close(); err != nil {
		return false, fmt.Errorf("store: close stale market stats: %w", err)
	}
	for _, m := range markets.list {
		if err := projectMarketStats(ctx, tx, m, first.Block, first.BlockTime); err != nil {
			return false, err
		}
	}
	if cycle.seen {
		if err := projectKeeperCycle(ctx, tx, first.Block, first.BlockTime, cycle); err != nil {
			return false, err
		}
	}
	return board, nil
}

// set keeps the distinct keys of a block in first-seen order, so projection
// rows are written in a deterministic order.
type set[T comparable] struct {
	seen map[T]struct{}
	list []T
}

func (s *set[T]) add(v T) {
	if s.seen == nil {
		s.seen = map[T]struct{}{}
	}
	if _, ok := s.seen[v]; ok {
		return
	}
	s.seen[v] = struct{}{}
	s.list = append(s.list, v)
}

type accountDay struct {
	account common.Address
	day     time.Time
}

// keeperCycle counts the logs of the perps_endblock receipt of one block.
type keeperCycle struct {
	seen         bool
	markets      int
	orders       int
	liquidations int
}

// exec1 runs a statement that must change exactly one projection row. When
// it changes none, the row of the stored projection seed of what is inserted
// and the statement runs once more.
func exec1(ctx context.Context, tx *sql.Tx, what, query string, args ...any) error {
	for seeded := false; ; seeded = true {
		res, err := tx.ExecContext(ctx, query, args...)
		if err != nil {
			return fmt.Errorf(projectionError, what, err)
		}
		n, err := res.RowsAffected()
		if err != nil {
			return fmt.Errorf(projectionError, what, err)
		}
		if n == 1 {
			return nil
		}
		if n == 0 && !seeded {
			ok, err := projectSeed(ctx, tx, what)
			if err != nil {
				return err
			}
			if ok {
				continue
			}
		}
		return fmt.Errorf("%w: %s", ErrNotProjected, what)
	}
}

// scan1 reads columns of the projection row of what, inserting the row of
// its stored projection seed when it has none.
func scan1(ctx context.Context, tx *sql.Tx, what, query, id string, dest ...any) error {
	err := tx.QueryRowContext(ctx, query, id).Scan(dest...)
	if errors.Is(err, sql.ErrNoRows) {
		ok, serr := projectSeed(ctx, tx, what)
		if serr != nil {
			return serr
		}
		if ok {
			err = tx.QueryRowContext(ctx, query, id).Scan(dest...)
		}
	}
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return fmt.Errorf("%w: %s", ErrNotProjected, what)
	case err != nil:
		return fmt.Errorf(projectionError, what, err)
	}
	return nil
}

func blockArg(b uint64) (int64, error) {
	if b > 1<<63-1 {
		return 0, fmt.Errorf("store: block %d exceeds bigint", b)
	}
	return int64(b), nil
}

const (
	positionOpenSQL = `INSERT INTO perps.positions_current (position_id, account, market_id, is_long, size_usd, collateral_usd,
    collateral_amount, collateral_token, entry_price, leverage, realized_pnl, status, opened_block)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, 'open', $11)
ON CONFLICT (position_id) DO UPDATE SET account = EXCLUDED.account, market_id = EXCLUDED.market_id, is_long = EXCLUDED.is_long,
    size_usd = EXCLUDED.size_usd, collateral_usd = EXCLUDED.collateral_usd, collateral_amount = EXCLUDED.collateral_amount,
    collateral_token = EXCLUDED.collateral_token, entry_price = EXCLUDED.entry_price, leverage = EXCLUDED.leverage,
    status = 'open', opened_block = EXCLUDED.opened_block, closed_block = NULL, take_profit_price = NULL, stop_loss_price = NULL`
	positionModifySQL  = `UPDATE perps.positions_current SET size_usd = $2, collateral_usd = $3, collateral_amount = $4 WHERE position_id = $1`
	positionEntrySQL   = `UPDATE perps.positions_current SET entry_price = $2 WHERE position_id = $1`
	positionTpSlSQL    = `UPDATE perps.positions_current SET take_profit_price = $2, stop_loss_price = $3 WHERE position_id = $1`
	positionFundingSQL = `UPDATE perps.positions_current SET collateral_usd = $2, collateral_amount = $3 WHERE position_id = $1`
	positionSizeSQL    = `SELECT size_usd FROM perps.positions_current WHERE position_id = $1 FOR UPDATE`
	positionResizeSQL  = `UPDATE perps.positions_current SET size_usd = $2 WHERE position_id = $1`
	// A full close is a liquidation when a Liquidation of the position is in
	// the same receipt; a partial liquidation slice leaves the position open.
	positionCloseSQL = `WITH historical AS (
    SELECT usd, amount FROM (
        SELECT block, tx_index, log_index, sub,
            CASE kind WHEN 'opened' THEN collateral_amount * 1000000000000::numeric ELSE new_collateral_usd END AS usd,
            CASE kind WHEN 'opened' THEN collateral_amount ELSE new_collateral_amount END AS amount
        FROM perps.position_events WHERE position_id = $1 AND kind IN ('opened', 'modified')
        UNION ALL
        SELECT block, tx_index, log_index, sub, new_collateral_usd, new_collateral_amount
        FROM perps.funding_payments WHERE position_id = $1
    ) e WHERE (block, tx_index, log_index, sub) <= ($4, $6, $7, $8)
    ORDER BY block DESC, tx_index DESC, log_index DESC, sub DESC LIMIT 1
)
UPDATE perps.positions_current SET realized_pnl = realized_pnl + $2::numeric,
    collateral_usd = CASE WHEN $3 THEN coalesce((SELECT usd FROM historical), collateral_usd) ELSE collateral_usd END,
    collateral_amount = CASE WHEN $3 THEN coalesce((SELECT amount FROM historical), collateral_amount) ELSE collateral_amount END,
    status = CASE WHEN NOT $3 THEN status
        WHEN EXISTS (SELECT 1 FROM perps.liquidations l WHERE l.position_id = $1 AND l.tx_hash = $5) THEN 'liquidated'
        ELSE 'closed' END,
    closed_block = CASE WHEN $3 THEN $4 ELSE closed_block END
WHERE position_id = $1`
	positionLiquidateSQL = `UPDATE perps.positions_current SET status = CASE
        WHEN status = 'closed' AND EXISTS (SELECT 1 FROM perps.position_events c WHERE c.kind = 'closed' AND c.position_id = $1
            AND c.is_full_close AND c.tx_hash = $2) THEN 'liquidated'
        ELSE status END
WHERE position_id = $1`
)

// projectPosition folds the position events of contracts/perps.md section 18
// into perps.positions_current; other rows are ignored.
func projectPosition(ctx context.Context, tx *sql.Tx, row decode.Row) error {
	switch r := row.(type) {
	case decode.PositionOpenedRow:
		collateralUSD, err := bigint.MulDiv(r.CollateralAmount, usdlToUSD, "1")
		if err != nil {
			return fmt.Errorf("project position %s collateral: %w", r.PositionID, err)
		}
		block, err := blockArg(r.Block)
		if err != nil {
			return err
		}
		return exec1(ctx, tx, positionPrefix+r.PositionID, positionOpenSQL, r.PositionID, r.User.Bytes(), r.MarketID, r.IsLong,
			r.SizeUSD, collateralUSD, r.CollateralAmount, r.CollateralToken.Bytes(), r.EntryPrice, r.Leverage, block)
	case decode.PositionModifiedRow:
		return exec1(ctx, tx, positionPrefix+r.PositionID, positionModifySQL, r.PositionID, r.NewSizeUSD, r.NewCollateralUSD, r.NewCollateralAmount)
	case decode.PositionEntryPriceChangedRow:
		return exec1(ctx, tx, positionPrefix+r.PositionID, positionEntrySQL, r.PositionID, r.NewEntryPrice)
	case decode.PositionTpSlSetRow:
		return exec1(ctx, tx, positionPrefix+r.PositionID, positionTpSlSQL, r.PositionID, r.TakeProfitPrice, r.StopLossPrice)
	case decode.PositionFundingAppliedRow:
		return exec1(ctx, tx, positionPrefix+r.PositionID, positionFundingSQL, r.PositionID, r.NewCollateralUSD, r.NewCollateralAmount)
	case decode.ADLExecutedRow:
		var size string
		if err := scan1(ctx, tx, positionPrefix+r.PositionID, positionSizeSQL, r.PositionID, &size); err != nil {
			return err
		}
		reduced, err := bigint.Sub(size, r.DeleveragedSizeUSD)
		if err != nil {
			return fmt.Errorf("project position %s adl: %w", r.PositionID, err)
		}
		return exec1(ctx, tx, positionPrefix+r.PositionID, positionResizeSQL, r.PositionID, reduced)
	case decode.PositionClosedRow:
		block, err := blockArg(r.Block)
		if err != nil {
			return err
		}
		return exec1(ctx, tx, positionPrefix+r.PositionID, positionCloseSQL, r.PositionID, r.RealizedPnl, r.IsFullClose, block, r.TxHash.Bytes(), r.TxIndex, r.LogIndex, r.Sub)
	case decode.LiquidationRow:
		return exec1(ctx, tx, positionPrefix+r.PositionID, positionLiquidateSQL, r.PositionID, r.TxHash.Bytes())
	}
	return nil
}

const (
	orderPlaceSQL = `INSERT INTO perps.orders (order_id, account, market_id, order_type, is_long, trigger_price, size_usd,
    remaining_size_usd, status, placed_block)
VALUES ($1, $2, $3, $4, $5, $6, $7, $7, 'active', $8)`
	orderOptionsSQL = `UPDATE perps.orders SET time_in_force = $2, reduce_only = $3, limit_price = $4, acceptable_price = $5,
    deadline = $6, cloid = $7 WHERE order_id = $1`
	orderTriggerSQL  = `UPDATE perps.orders SET status = CASE WHEN status = 'active' THEN 'triggered' ELSE status END WHERE order_id = $1`
	orderExecutedSQL = `UPDATE perps.orders SET position_id = $2, execution_price = $3,
    status = CASE WHEN order_type IN (2, 3, 4, 5) AND status IN ('active', 'triggered') THEN 'filled' ELSE status END,
    closed_block = CASE WHEN order_type IN (2, 3, 4, 5) AND status IN ('active', 'triggered') THEN $4 ELSE closed_block END
WHERE order_id = $1`
	orderCancelSQL = `UPDATE perps.orders SET status = CASE
        WHEN status IN ('active', 'triggered') OR (order_type IN (2, 3, 4, 5) AND status = 'filled' AND closed_block = $2)
        THEN 'cancelled' ELSE status END,
    closed_block = CASE
        WHEN status IN ('active', 'triggered') OR (order_type IN (2, 3, 4, 5) AND status = 'filled' AND closed_block = $2)
        THEN $2 ELSE closed_block END
WHERE order_id = $1`
	orderCloseSQL = `UPDATE perps.orders SET status = CASE WHEN status IN ('active', 'triggered') THEN $2 ELSE status END,
    closed_block = CASE WHEN status IN ('active', 'triggered') THEN $3 ELSE closed_block END
WHERE order_id = $1`
	orderRemainingSQL = `SELECT remaining_size_usd, order_type, limit_price FROM perps.orders WHERE order_id = $1 FOR UPDATE`
	orderFillSQL      = `UPDATE perps.orders SET remaining_size_usd = $2::numeric,
    status = CASE WHEN $2::numeric = 0 AND status IN ('active', 'triggered') THEN 'filled' ELSE status END,
    closed_block = CASE WHEN $2::numeric = 0 AND status IN ('active', 'triggered') THEN $3 ELSE closed_block END
WHERE order_id = $1`
)

// projectOrder folds the order lifecycle of contracts/data-services.md
// section 2 into perps.orders; other rows are ignored.
func projectOrder(ctx context.Context, tx *sql.Tx, row decode.Row) error {
	f := row.Common()
	block, err := blockArg(f.Block)
	if err != nil {
		return err
	}
	switch r := row.(type) {
	case decode.OrderPlacedRow:
		return exec1(ctx, tx, orderPrefix+r.OrderID, orderPlaceSQL, r.OrderID, r.User.Bytes(), r.MarketID, int16(r.OrderType), r.IsLong,
			r.TriggerPrice, r.SizeUSD, block)
	case decode.OrderOptionsRow:
		return exec1(ctx, tx, orderPrefix+r.OrderID, orderOptionsSQL, r.OrderID, int16(r.TimeInForce), r.ReduceOnly, r.LimitPrice,
			r.AcceptablePrice, r.Deadline, r.Cloid[:])
	case decode.OrderTriggeredRow:
		return exec1(ctx, tx, orderPrefix+r.OrderID, orderTriggerSQL, r.OrderID)
	case decode.OrderExecutedRow:
		return exec1(ctx, tx, orderPrefix+r.OrderID, orderExecutedSQL, r.OrderID, r.PositionID, r.ExecutionPrice, block)
	case decode.OrderCancelledRow:
		return exec1(ctx, tx, orderPrefix+r.OrderID, orderCancelSQL, r.OrderID, block)
	case decode.OrderExpiredRow:
		return exec1(ctx, tx, orderPrefix+r.OrderID, orderCloseSQL, r.OrderID, expiredStatus, block)
	case decode.FillRow:
		for _, id := range []string{r.MakerOrderID, r.TakerOrderID} {
			if id == "0" {
				continue
			}
			if err := fillOrder(ctx, tx, id, r.SizeUSD, r.Price, block); err != nil {
				return err
			}
		}
	}
	return nil
}

func fillOrder(ctx context.Context, tx *sql.Tx, orderID, size, price string, block int64) error {
	var remaining string
	var kind int16
	var limit sql.NullString
	if err := scan1(ctx, tx, orderPrefix+orderID, orderRemainingSQL, orderID, &remaining, &kind, &limit); err != nil {
		return err
	}
	if (kind == 0 || kind == 1) && limit.Valid && limit.String != "0" && price != "0" {
		amount, err := bigint.MulDivCeil(size, limit.String, price)
		if err != nil {
			return fmt.Errorf("project order %s fill: %w", orderID, err)
		}
		size = amount
	}
	left, err := bigint.Sub(remaining, size)
	if err != nil {
		return fmt.Errorf("project order %s fill: %w", orderID, err)
	}
	return exec1(ctx, tx, orderPrefix+orderID, orderFillSQL, orderID, left, block)
}

const (
	spotEventSQL = `SELECT kind, order_id, "user", order_type, amount, target_price, token, stablecoin, execution_price,
    expires_at, stop_price, limit_price, trigger_price, receipt_kind, block
FROM perps.spot_order_events WHERE tx_hash = $1 AND log_index = $2 AND sub = $3`
	spotPlaceSQL = `INSERT INTO perps.spot_orders (order_id, account, kind, order_type, side, token, stablecoin, amount,
    target_price, stop_price, limit_price, trigger_price, status, placed_block)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'open', $13)`
	spotModifySQL   = `UPDATE perps.spot_orders SET target_price = $3, expires_at = $4 WHERE kind = $1 AND order_id = $2`
	spotActivateSQL = `UPDATE perps.spot_orders SET status = CASE WHEN status = 'open' THEN 'activated' ELSE status END
WHERE kind = $1 AND order_id = $2`
	spotCloseSQL = `UPDATE perps.spot_orders SET status = CASE WHEN status IN ('open', 'activated') THEN $3 ELSE status END,
    execution_price = CASE WHEN status IN ('open', 'activated') THEN $4 ELSE execution_price END,
    closed_block = CASE WHEN status IN ('open', 'activated') THEN $5 ELSE closed_block END
WHERE kind = $1 AND order_id = $2`
)

// projectSpotOrder folds the stored perps.spot_order_events row of f into
// perps.spot_orders keyed (kind, order_id). A stop-limit or stop-loss
// cancellation in the spot EndBlock receipt is the expiry sweep, the only
// EndBlock path that ends a resting stop order (contracts/spot.md, Expiry).
func projectSpotOrder(ctx context.Context, tx *sql.Tx, f decode.Fact) error {
	var (
		eventKind, orderID, receiptKind                          string
		user, token, stablecoin                                  []byte
		orderType                                                sql.NullInt16
		amount, target, execution, expires, stop, limit, trigger sql.NullString
		block                                                    int64
	)
	err := tx.QueryRowContext(ctx, spotEventSQL, f.TxHash.Bytes(), f.LogIndex, f.Sub).Scan(&eventKind, &orderID, &user, &orderType,
		&amount, &target, &token, &stablecoin, &execution, &expires, &stop, &limit, &trigger, &receiptKind, &block)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return fmt.Errorf("%w: spot order event %s/%d/%d", ErrNotProjected, f.TxHash, f.LogIndex, f.Sub)
	case err != nil:
		return fmt.Errorf("project spot order event: %w", err)
	}
	var kind, action string
	for _, k := range spotKinds {
		if rest, ok := strings.CutPrefix(eventKind, k.prefix); ok {
			kind, action = k.kind, rest
			break
		}
	}
	what := "spot order " + kind + " " + orderID
	switch action {
	case "created":
		side, err := spotSide(kind, orderType)
		if err != nil {
			return fmt.Errorf(projectionError, what, err)
		}
		return exec1(ctx, tx, what, spotPlaceSQL, orderID, user, kind, orderType, side, token, stablecoin, amount, target, stop,
			limit, trigger, block)
	case "modified":
		return exec1(ctx, tx, what, spotModifySQL, kind, orderID, target, expires)
	case "activated":
		return exec1(ctx, tx, what, spotActivateSQL, kind, orderID)
	case "executed":
		return exec1(ctx, tx, what, spotCloseSQL, kind, orderID, "executed", execution, block)
	case expiredStatus:
		return exec1(ctx, tx, what, spotCloseSQL, kind, orderID, expiredStatus, nil, block)
	case cancelledStatus:
		status := cancelledStatus
		if kind != limitOrder && receiptKind == string(decode.ReceiptSpotEndBlock) {
			status = expiredStatus
		}
		return exec1(ctx, tx, what, spotCloseSQL, kind, orderID, status, nil, block)
	}
	return fmt.Errorf("store: unknown spot order event kind %q", eventKind)
}

// spotSide maps the order type of a created spot order to its side: limit 0
// buy and 1 sell, stop-limit 3 buy and 4 sell, a stop-loss always sells.
func spotSide(kind string, orderType sql.NullInt16) (string, error) {
	if kind == "stop_loss" {
		return "sell", nil
	}
	if !orderType.Valid {
		return "", errors.New("order type missing")
	}
	switch {
	case kind == limitOrder && orderType.Int16 == spotLimitBuy, kind == stopLimitOrder && orderType.Int16 == spotStopLimitBuy:
		return "buy", nil
	case kind == limitOrder && orderType.Int16 == spotLimitSell, kind == stopLimitOrder && orderType.Int16 == spotStopLimitSell:
		return "sell", nil
	}
	return "", fmt.Errorf("order type %d is not a %s order", orderType.Int16, kind)
}

func spotTokensSQL(table, columns string) string {
	return `INSERT INTO perps.spot_token_seen (token, first_block)
SELECT v.token, min(s.block) FROM perps.` + table + ` s CROSS JOIN LATERAL (VALUES ` + columns + `) v(token)
WHERE s.tx_hash = $1 AND s.log_index = $2 AND s.sub = $3 AND v.token IS NOT NULL GROUP BY v.token
ON CONFLICT (token) DO UPDATE SET first_block = LEAST(perps.spot_token_seen.first_block, EXCLUDED.first_block)`
}

var spotTokenQueries = map[string]string{
	spotSwapsTable:    spotTokensSQL(spotSwapsTable, `(s.stablecoin), (s.token), (s.token_other), (s.token_in), (s.token_out)`),
	spotOrderTable:    spotTokensSQL(spotOrderTable, `(s.token), (s.stablecoin)`),
	spotRegistryTable: spotTokensSQL(spotRegistryTable, `(s.token), (s.share_token)`),
}

// projectSpotTokens records every token of the stored spot swap, order or
// registry row of f in perps.spot_token_seen.
func projectSpotTokens(ctx context.Context, tx *sql.Tx, table string, f decode.Fact) error {
	res, err := tx.ExecContext(ctx, spotTokenQueries[table], f.TxHash.Bytes(), f.LogIndex, f.Sub)
	if err != nil {
		return fmt.Errorf("project spot tokens of %s: %w", table, err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("project spot tokens of %s: %w", table, err)
	}
	if n == 0 {
		return fmt.Errorf("%w: %s row %s/%d/%d", ErrNotProjected, table, f.TxHash, f.LogIndex, f.Sub)
	}
	return nil
}

const marginSQL = `WITH anchors AS (
    SELECT block, tx_index, log_index, sub, new_balance::numeric AS balance
    FROM perps.collateral_events WHERE account = $1 AND block <= $3 AND kind IN ('deposited', 'withdrawn')
    UNION ALL
    SELECT block, tx_index, log_index, sub, collateral_amount::numeric
    FROM perps.position_events WHERE account = $1 AND block <= $3 AND kind = 'opened'
    UNION ALL
    SELECT block, tx_index, log_index, sub, new_collateral_amount::numeric
    FROM perps.funding_payments WHERE account = $1 AND block <= $3
), snapshot AS (
    SELECT * FROM anchors ORDER BY block DESC, tx_index DESC, log_index DESC, sub DESC LIMIT 1
), seeds AS (
    SELECT id, block, size_usd, collateral_usd, collateral_amount, path, height
    FROM perps.projection_seeds
    WHERE NOT EXISTS (SELECT 1 FROM snapshot)
      AND kind = 'position' AND account = $1 AND collateral_token = $2 AND block <= $3
), seed_span AS (
    SELECT min(block) AS first_block, max(block) AS last_block,
        sum(collateral_amount) AS balance, sum(collateral_usd) AS usd,
        bool_and(path = 'at_height' AND height = block - 1 AND size_usd > 0
            AND collateral_amount = div(collateral_usd, 1000000000000::numeric)) AS historical
    FROM seeds HAVING count(*) > 0
), sizes AS (
    -- positions_current already includes the triggering block (and on later
    -- folds, subsequent blocks). Replay only size changes BEFORE the last seed.
    SELECT s.*, span.first_block, span.last_block,
        sum(s.size_usd) OVER () AS first_total,
        sum(coalesce(e.size, s.size_usd) - coalesce(a.reduced, 0)) OVER () AS last_total
    FROM seed_span span CROSS JOIN seeds s
    LEFT JOIN LATERAL (
        SELECT block, tx_index, log_index, sub,
            CASE WHEN kind = 'closed' THEN 0 ELSE new_size_usd END AS size
        FROM perps.position_events
        WHERE position_id = s.id AND block >= s.block AND block < span.last_block
          AND (kind = 'modified' OR (kind = 'closed' AND is_full_close))
        ORDER BY block DESC, tx_index DESC, log_index DESC, sub DESC LIMIT 1
    ) e ON true
    LEFT JOIN LATERAL (
        SELECT sum(deleveraged_size_usd) AS reduced FROM perps.adl_events
        WHERE position_id = s.id AND kind = 'adl' AND block >= s.block AND block < span.last_block
          AND (e.block IS NULL OR (block, tx_index, log_index, sub) > (e.block, e.tx_index, e.log_index, e.sub))
    ) a ON true
    WHERE span.first_block < span.last_block AND span.historical
), estimates AS (
    -- Invert the getter's floor in USD before converting to whole USDL units.
    -- Keep the intersection of the possible integer balances at each height.
    SELECT block,
        max(div(collateral_usd * total + scale - 1, scale)) AS low,
        min(div((collateral_usd + 1) * total - 1, scale)) AS high
    FROM (
        SELECT block, collateral_usd, size_usd * 1000000000000::numeric AS scale,
            CASE WHEN block = first_block THEN first_total ELSE last_total END AS total
        FROM sizes WHERE block IN (first_block, last_block)
    ) observations GROUP BY block
), changes AS NOT MATERIALIZED (
    SELECT block, tx_index, log_index, sub,
        CASE kind WHEN 'transferred_in' THEN amount::numeric ELSE -amount END AS delta
    FROM perps.collateral_events WHERE account = $1 AND block <= $3 AND kind IN ('transferred_in', 'transferred_out')
    UNION ALL
    SELECT block, tx_index, log_index, sub, CASE fee_type WHEN 4 THEN fee_tokens::numeric ELSE -fee_tokens END
    FROM perps.fees WHERE account = $1 AND block <= $3
    UNION ALL
    SELECT t.block, t.tx_index, coalesce(p.log_index, t.log_index), coalesce(p.sub, t.sub),
        CASE WHEN t.gross_pnl < 0 THEN -div(-t.gross_pnl + 999999999999::numeric, 1000000000000::numeric)
             ELSE div(t.gross_pnl, 1000000000000::numeric) END
    FROM perps.trade_settlements t LEFT JOIN LATERAL (
        SELECT log_index, sub FROM perps.position_events e
        WHERE e.position_id = t.position_id AND e.tx_hash = t.tx_hash
          AND e.kind IN ('closed', 'modified', 'opened')
          AND (e.log_index, e.sub) < (t.log_index, t.sub)
        ORDER BY e.log_index DESC, e.sub DESC LIMIT 1
    ) p ON true
    WHERE t.account = $1 AND t.block <= $3 AND t.gross_pnl <> 0
), confirmed AS (
    -- Unseen positions or changing marks can invalidate the indexed sizes.
    -- Accept a new anchor only if both heights independently imply the same
    -- balance after applying the intervening events (including loss saturation).
    SELECT span.last_block AS block, last_seed.low AS balance
    FROM seed_span span
    JOIN estimates first_seed ON first_seed.block = span.first_block AND first_seed.low = first_seed.high
    JOIN estimates last_seed ON last_seed.block = span.last_block AND last_seed.low = last_seed.high
    CROSS JOIN LATERAL (
        SELECT coalesce(sum(delta), 0) AS net, greatest(-min(running), 0) AS required
        FROM (
            SELECT delta, sum(delta) OVER (ORDER BY block, tx_index, log_index, sub ROWS UNBOUNDED PRECEDING) AS running
            FROM changes WHERE block >= span.first_block AND block < span.last_block
        ) before_seed
    ) t
    WHERE greatest(first_seed.low, t.required) + t.net = last_seed.low
), base AS (
    SELECT *, balance * 1000000000000::numeric AS usd FROM snapshot
    UNION ALL
    SELECT coalesce(c.block, s.first_block), -1, -1, -1,
        coalesce(c.balance, s.balance), coalesce(c.balance * 1000000000000::numeric, s.usd)
    FROM seed_span s LEFT JOIN confirmed c ON true
), later AS (
    SELECT delta, sum(delta) OVER (ORDER BY block, tx_index, log_index, sub ROWS UNBOUNDED PRECEDING) AS running
    FROM changes c
    WHERE NOT EXISTS (SELECT 1 FROM base)
       OR (c.block, c.tx_index, c.log_index, c.sub) > (SELECT block, tx_index, log_index, sub FROM base)
), totals AS (
    -- Clamping after every change forgives exactly the largest shortfall.
    -- Compute it once instead of rescanning the events for every delta.
    SELECT coalesce(sum(delta), 0) AS net, greatest(-min(running), 0) AS required
    FROM later
), final AS (
    -- The getter's USD share need not round-trip through whole USDL units.
    SELECT greatest(b.balance, t.required) + t.net AS balance,
        greatest(b.usd, t.required * 1000000000000::numeric) + t.net * 1000000000000::numeric AS usd
    FROM totals t LEFT JOIN base b ON true
), shares AS (
    SELECT p.position_id, div(f.usd * p.size_usd, nullif(sum(p.size_usd) OVER (), 0)) AS usd,
        div(f.balance * p.size_usd, nullif(sum(p.size_usd) OVER (), 0)) AS amount
    FROM perps.positions_current p CROSS JOIN final f
    WHERE p.account = $1 AND p.collateral_token = $2 AND p.status = 'open'
), positions AS (
    UPDATE perps.positions_current p SET collateral_usd = s.usd, collateral_amount = s.amount
    FROM shares s WHERE p.position_id = s.position_id
)
INSERT INTO perps.account_margin (account, token, balance, locked, margin_mode, updated_block)
SELECT $1, $2, (SELECT balance FROM final),
    coalesce((SELECT sum(div(p.size_usd * 1000000000000000000::numeric + p.leverage * 1000000000000::numeric - 1,
        p.leverage * 1000000000000::numeric))
        FROM perps.positions_current p WHERE p.account = $1 AND p.status = 'open'), 0), 0, $3
ON CONFLICT (account, token) DO UPDATE SET balance = EXCLUDED.balance, locked = EXCLUDED.locked, updated_block = EXCLUDED.updated_block`

// projectMargin folds account collateral snapshots and later transfers, fees
// and settled PnL. Funding snapshots already include the applied funding.
// Settlement PnL belongs at its position event, before fees and a flip's open.
// Open positions share the account collateral by their indexed notional;
// closed positions retain their last position event's margin.
func projectMargin(ctx context.Context, tx *sql.Tx, account common.Address, block uint64) error {
	b, err := blockArg(block)
	if err != nil {
		return err
	}
	return exec1(ctx, tx, "margin "+account.Hex(), marginSQL, account.Bytes(), USDL.Bytes(), b)
}

const statsSQL = `WITH s AS (SELECT count(*) AS n, COALESCE(sum(size_usd), 0) AS vol FROM perps.trade_settlements WHERE account = $1),
f AS (SELECT GREATEST(COALESCE(sum(fee_usd) FILTER (WHERE fee_type <> 4), 0) - COALESCE(sum(fee_usd) FILTER (WHERE fee_type = 4), 0), 0) AS net
    FROM perps.fees WHERE account = $1),
fu AS (SELECT COALESCE(sum(funding_payment_usd), 0) AS v FROM perps.funding_payments WHERE account = $1),
c AS (SELECT COALESCE(sum(realized_pnl), 0) AS pnl, count(*) FILTER (WHERE realized_pnl > 0) AS w,
    count(*) FILTER (WHERE realized_pnl < 0) AS l FROM perps.position_events WHERE account = $1 AND kind = 'closed'),
q AS (SELECT count(*) AS n FROM perps.liquidations WHERE account = $1)
INSERT INTO perps.user_stats (account, trades_count, volume_usd, fees_usd, funding_usd, realized_pnl, total_pnl, win_count,
    loss_count, liquidations, updated_block)
SELECT $1, s.n, s.vol, f.net, fu.v, c.pnl, c.pnl - f.net + fu.v, c.w, c.l, q.n, $2 FROM s, f, fu, c, q
ON CONFLICT (account) DO UPDATE SET trades_count = EXCLUDED.trades_count, volume_usd = EXCLUDED.volume_usd,
    fees_usd = EXCLUDED.fees_usd, funding_usd = EXCLUDED.funding_usd, realized_pnl = EXCLUDED.realized_pnl,
    total_pnl = EXCLUDED.total_pnl, win_count = EXCLUDED.win_count, loss_count = EXCLUDED.loss_count,
    liquidations = EXCLUDED.liquidations, updated_block = EXCLUDED.updated_block`

// projectStats recomputes the perps.user_stats row of account: trades and
// volume from TradeSettled, fees net of maker rebates, funding from
// PositionFundingApplied, win and loss counts from PositionClosed realized_pnl
// and total_pnl = realized_pnl - fees_usd + funding_usd.
func projectStats(ctx context.Context, tx *sql.Tx, account common.Address, block uint64) error {
	b, err := blockArg(block)
	if err != nil {
		return err
	}
	return exec1(ctx, tx, "stats "+account.Hex(), statsSQL, account.Bytes(), b)
}

const staleMarketStatsSQL = `SELECT s.market_id
FROM perps.market_stats_rolling s
JOIN perps.markets m ON m.market_id = s.market_id
JOIN perps.blocks b ON b.number = s.updated_block
WHERE EXISTS (
    SELECT 1 FROM perps.fills f
    CROSS JOIN (VALUES (interval '24 hours'), (interval '168 hours'), (interval '720 hours')) w(span)
    WHERE f.market_id = s.market_id
      AND f.block_time > b.time - w.span
      AND f.block_time <= $1::timestamptz - w.span
)
ORDER BY s.market_id`

const marketStatsSQL = `INSERT INTO perps.market_stats_rolling (market_id, volume_24h, volume_7d, volume_30d, trades_count,
    open_interest_long, open_interest_short, high_24h, low_24h, open_24h, last_price, updated_block)
SELECT $1,
    COALESCE((SELECT sum(size_usd) FROM perps.fills WHERE market_id = $1 AND block_time > $2::timestamptz - interval '24 hours'), 0),
    COALESCE((SELECT sum(size_usd) FROM perps.fills WHERE market_id = $1 AND block_time > $2::timestamptz - interval '168 hours'), 0),
    COALESCE((SELECT sum(size_usd) FROM perps.fills WHERE market_id = $1 AND block_time > $2::timestamptz - interval '720 hours'), 0),
    (SELECT count(*) FROM perps.fills WHERE market_id = $1),
    COALESCE(oi.long_oi, 0), COALESCE(oi.short_oi, 0),
    (SELECT max(price) FROM perps.fills WHERE market_id = $1 AND block_time > $2::timestamptz - interval '24 hours'),
    (SELECT min(price) FROM perps.fills WHERE market_id = $1 AND block_time > $2::timestamptz - interval '24 hours'),
    (SELECT price FROM perps.fills WHERE market_id = $1 AND block_time > $2::timestamptz - interval '24 hours'
        ORDER BY block, tx_index, log_index, sub LIMIT 1),
    (SELECT price FROM perps.fills WHERE market_id = $1 ORDER BY block DESC, tx_index DESC, log_index DESC, sub DESC LIMIT 1),
    $3
FROM (SELECT 1) one
LEFT JOIN LATERAL (SELECT long_oi, short_oi FROM perps.open_interest WHERE market_id = $1
    ORDER BY block DESC, tx_index DESC, log_index DESC, sub DESC LIMIT 1) oi ON true
ON CONFLICT (market_id) DO UPDATE SET volume_24h = EXCLUDED.volume_24h, volume_7d = EXCLUDED.volume_7d,
    volume_30d = EXCLUDED.volume_30d, trades_count = EXCLUDED.trades_count, open_interest_long = EXCLUDED.open_interest_long,
    open_interest_short = EXCLUDED.open_interest_short, high_24h = EXCLUDED.high_24h, low_24h = EXCLUDED.low_24h,
    open_24h = EXCLUDED.open_24h, last_price = EXCLUDED.last_price, updated_block = EXCLUDED.updated_block`

// projectMarketStats recomputes the perps.market_stats_rolling row of market
// from its fills, each Fill counted once per match, over the windows ending at
// the block time, and its latest OpenInterestChanged.
func projectMarketStats(ctx context.Context, tx *sql.Tx, market string, block uint64, blockTime time.Time) error {
	b, err := blockArg(block)
	if err != nil {
		return err
	}
	return exec1(ctx, tx, "market stats "+market, marketStatsSQL, market, blockTime.UTC(), b)
}

const keeperCycleSQL = `INSERT INTO perps.keeper_cycles (block, block_time, markets_updated, orders_executed, liquidations_executed,
    orders_failed, liquidations_failed)
VALUES ($1, $2, $3, $4, $5, 0, 0)
ON CONFLICT (block) DO UPDATE SET block_time = EXCLUDED.block_time, markets_updated = EXCLUDED.markets_updated,
    orders_executed = EXCLUDED.orders_executed, liquidations_executed = EXCLUDED.liquidations_executed`

// projectKeeperCycle writes the perps.keeper_cycles row of the perps_endblock
// receipt of block from its MarkPriceUpdated, OrderExecuted and Liquidation
// counts; both failed counts are 0.
func projectKeeperCycle(ctx context.Context, tx *sql.Tx, block uint64, blockTime time.Time, k keeperCycle) error {
	b, err := blockArg(block)
	if err != nil {
		return err
	}
	return exec1(ctx, tx, "keeper cycle", keeperCycleSQL, b, blockTime.UTC(), k.markets, k.orders, k.liquidations)
}

// Snapshotter writes the hourly perps.market_snapshots and
// perps.protocol_snapshots rows (contracts/data-services.md section 2).
type Snapshotter struct{}

const (
	previousBlockTimeSQL = `SELECT time FROM perps.blocks WHERE number < $1 ORDER BY number DESC LIMIT 1`
	marketSnapshotSQL    = `INSERT INTO perps.market_snapshots (market_id, hour, mark_price, index_price, funding_rate, volume_usd, trades_count)
SELECT m.market_id, $1, mp.mark_price, mp.index_price, fr.new_rate_per_second, COALESCE(v.vol, 0), v.n
FROM perps.markets m
JOIN LATERAL (SELECT mark_price, index_price FROM perps.mark_prices WHERE market_id = m.market_id AND block_time < $1
    ORDER BY block DESC, tx_index DESC, log_index DESC, sub DESC LIMIT 1) mp ON true
LEFT JOIN LATERAL (SELECT new_rate_per_second FROM perps.funding_rates WHERE market_id = m.market_id AND block_time < $1
    ORDER BY block DESC, tx_index DESC, log_index DESC, sub DESC LIMIT 1) fr ON true
CROSS JOIN LATERAL (SELECT sum(size_usd) AS vol, count(*) AS n FROM perps.fills WHERE market_id = m.market_id
    AND block_time >= $1::timestamptz - interval '1 hour' AND block_time < $1) v
ON CONFLICT (market_id, hour) DO NOTHING`
	protocolSnapshotSQL = `INSERT INTO perps.protocol_snapshots (hour, total_volume_usd, total_oi_usd, total_fees_usd, tvl_usd,
    insurance_total_usd, accounts, trades_count)
SELECT $1,
    (SELECT COALESCE(sum(size_usd), 0) FROM perps.fills WHERE block_time < $1),
    (SELECT COALESCE(sum(o.long_oi + o.short_oi), 0) FROM (SELECT DISTINCT ON (market_id) long_oi, short_oi FROM perps.open_interest
        WHERE block_time < $1 ORDER BY market_id, block DESC, tx_index DESC, log_index DESC, sub DESC) o),
    (SELECT GREATEST(COALESCE(sum(fee_usd) FILTER (WHERE fee_type <> 4), 0) - COALESCE(sum(fee_usd) FILTER (WHERE fee_type = 4), 0), 0)
        FROM perps.fees WHERE block_time < $1),
    (SELECT COALESCE(sum(CASE kind WHEN 'in' THEN value ELSE -value END), 0) FROM perps.usdl_transfers WHERE block_time < $1),
    COALESCE(d.new_balance, 0) + COALESCE((SELECT sum(c.amount) FROM perps.insurance_events c
        WHERE c.kind = 'contribution' AND c.block_time < $1
            AND (d.block IS NULL OR (c.block, c.tx_index, c.log_index, c.sub) > (d.block, d.tx_index, d.log_index, d.sub))), 0),
    (SELECT count(*) FROM (SELECT maker FROM perps.fills WHERE block_time < $1 UNION SELECT taker FROM perps.fills WHERE block_time < $1) a),
    (SELECT count(*) FROM perps.fills WHERE block_time < $1)
FROM (SELECT 1) one
LEFT JOIN LATERAL (SELECT new_balance, block, tx_index, log_index, sub FROM perps.insurance_events WHERE kind = 'draw' AND block_time < $1
    ORDER BY block DESC, tx_index DESC, log_index DESC, sub DESC LIMIT 1) d ON true
ON CONFLICT (hour) DO NOTHING`
)

// Snapshot writes, for every UTC hour boundary h with previous block time < h
// <= blockTime, one market_snapshots row per market with a mark price and one
// protocol_snapshots row from the facts before h: tvl_usd is the USDL into
// minus out of the venue custody addresses, insurance_total_usd the balance of
// the latest InsuranceDraw plus the later contributions. WriteBlock calls it
// after inserting the perps.blocks row of block; the first indexed block has
// no previous block and writes nothing.
func (Snapshotter) Snapshot(ctx context.Context, tx *sql.Tx, block uint64, blockTime time.Time) error {
	b, err := blockArg(block)
	if err != nil {
		return err
	}
	var prev time.Time
	switch err := tx.QueryRowContext(ctx, previousBlockTimeSQL, b).Scan(&prev); {
	case errors.Is(err, sql.ErrNoRows):
		return nil
	case err != nil:
		return fmt.Errorf("snapshot: previous block time: %w", err)
	}
	end := blockTime.UTC()
	for h := prev.UTC().Truncate(time.Hour).Add(time.Hour); !h.After(end); h = h.Add(time.Hour) {
		if _, err := tx.ExecContext(ctx, marketSnapshotSQL, h); err != nil {
			return fmt.Errorf("snapshot markets at %s: %w", h.Format(time.RFC3339), err)
		}
		if _, err := tx.ExecContext(ctx, protocolSnapshotSQL, h); err != nil {
			return fmt.Errorf("snapshot protocol at %s: %w", h.Format(time.RFC3339), err)
		}
	}
	return nil
}
