package store

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5"
)

type WindowActivity struct {
	Buys    string `json:"buys"`
	Sells   string `json:"sells"`
	BuyRaw  string `json:"buyRaw"`
	SellRaw string `json:"sellRaw"`
}
type PoolActivity struct {
	Pool      string                    `json:"poolAddress"`
	End       string                    `json:"windowEnd"`
	Upper     json.RawMessage           `json:"sourceUpperPosition"`
	Windows   map[string]WindowActivity `json:"windows"`
	UsdlFees  string                    `json:"usdlFeesRaw"`
	TokenFees string                    `json:"tokenFeesRaw"`
}

// PoolActivity pins the side breakdown and lifetime fees to the same inclusive
// chain position and exclusive time bound as the public stats projection.
func (s *AccountingReadModel) PoolActivity(ctx context.Context, pool string) (PoolActivity, error) {
	var out PoolActivity
	values, err := s.PublicProjections(ctx, []string{"market.stats." + pool})
	if err != nil {
		return out, err
	}
	if len(values) != 1 {
		return out, ErrAccountingNotReady
	}
	var stats struct {
		WindowEnd                       string
		SourceUpperPosition             json.RawMessage
		Volume24hRaw, Buys24h, Sells24h string
	}
	if json.Unmarshal(values[0].Payload, &stats) != nil {
		return out, ErrDataIntegrity
	}
	end, err := time.Parse(time.RFC3339Nano, stats.WindowEnd)
	if err != nil {
		return out, ErrDataIntegrity
	}
	out = PoolActivity{Pool: pool, End: stats.WindowEnd, Upper: stats.SourceUpperPosition, Windows: make(map[string]WindowActivity)}
	rows, err := s.pool.Query(ctx, `WITH facts AS (
 SELECT fill->>'side' side,(fill->>'blockTimestampSeconds')::bigint ts,
 (fill->>'usdlAmountRaw')::numeric amount,(fill->>'feeRaw')::numeric fee
 FROM `+pgx.Identifier{s.config.StatsSchema, "accounting_market_commits_v1"}.Sanitize()+`
 WHERE projection_version=$1 AND pool=$2 AND
 ((fill->'position'->>'height')::numeric,(fill->'position'->>'transactionIndex')::numeric,(fill->'position'->>'logIndex')::numeric)
 <= (($3::jsonb->>'height')::numeric,($3::jsonb->>'transactionIndex')::numeric,($3::jsonb->>'logIndex')::numeric)
 )
 SELECT name,count(*) FILTER(WHERE side='buy')::text,count(*) FILTER(WHERE side='sell')::text,
 coalesce(sum(amount) FILTER(WHERE side='buy'),0)::text,coalesce(sum(amount) FILTER(WHERE side='sell'),0)::text,
 coalesce(sum(fee) FILTER(WHERE side='buy'),0)::text,coalesce(sum(fee) FILTER(WHERE side='sell'),0)::text,
 coalesce(sum(amount),0)::text
 FROM (VALUES ('5m',300),('1h',3600),('6h',21600),('24h',86400),('life',NULL)) windows(name,seconds)
 LEFT JOIN facts ON ts<$4::bigint AND (seconds IS NULL OR ts>=$4::bigint-seconds) GROUP BY name`, s.config.ProjectionVersion, pool, out.Upper, end.Unix())
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var name, buyFee, sellFee, total string
		var w WindowActivity
		if err = rows.Scan(&name, &w.Buys, &w.Sells, &w.BuyRaw, &w.SellRaw, &buyFee, &sellFee, &total); err != nil {
			return out, err
		}
		if name == "life" {
			out.UsdlFees, out.TokenFees = buyFee, sellFee
			continue
		}
		if name == "24h" && (total != stats.Volume24hRaw || w.Buys != stats.Buys24h || w.Sells != stats.Sells24h) {
			return out, ErrAccountingNotReady
		}
		out.Windows[name] = w
	}
	return out, rows.Err()
}
