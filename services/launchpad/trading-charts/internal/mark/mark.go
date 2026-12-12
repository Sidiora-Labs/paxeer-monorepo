// Package mark binds chart prices to qualified Swap and TokenDeployed events.
package mark

import (
	"context"
	"math/big"
	"strconv"
	"strings"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/jackc/pgx/v5"
)

const Legacy = "qualified-exact-v2"
const Algorithm = "qualified-mark-v3"

type Point struct {
	Wad    string `json:"wad"`
	Supply string `json:"supply"`
	Value  string `json:"value"`
}

func New(wad *big.Int, supply string) (Point, error) {
	s, err := accounting.Uint(supply)
	if err != nil || s.Sign() <= 0 || wad == nil || wad.Sign() < 0 || wad.BitLen() > 256 {
		return Point{}, accounting.ErrSwapMark
	}
	return Point{wad.String(), supply, accounting.WadValue(s, wad).String()}, nil
}

func (p Point) Price() (*big.Rat, error) {
	w, err := accounting.Uint(p.Wad)
	if err != nil {
		return nil, err
	}
	expected, err := New(w, p.Supply)
	if err != nil || expected != p {
		return nil, accounting.ErrSwapMark
	}
	return new(big.Rat).SetFrac(w, big.NewInt(1e18)), nil
}

// The v2 sourceReference is bounded to 256 characters. Hex fits the full
// receipt digest, uint256 supply and floor(uint256 * uint256 / 1e18).
func (p Point) Reference(receipt string) string {
	s, _ := new(big.Int).SetString(p.Supply, 10)
	v, _ := new(big.Int).SetString(p.Value, 10)
	return receipt + ":" + s.Text(16) + ":" + v.Text(16)
}
func Parse(ref string, price *big.Rat) (Point, error) {
	parts := strings.Split(ref, ":")
	if len(ref) > 256 || len(parts) != 3 || len(parts[0]) != 64 {
		return Point{}, accounting.ErrSwapMark
	}
	s, ok := new(big.Int).SetString(parts[1], 16)
	w := new(big.Rat).Mul(price, big.NewRat(1e18, 1))
	if !ok || !w.IsInt() {
		return Point{}, accounting.ErrSwapMark
	}
	p, err := New(w.Num(), s.String())
	if err != nil || p.Reference(parts[0]) != ref {
		return Point{}, accounting.ErrSwapMark
	}
	return p, nil
}

const Columns = `r.emitter,r.block_hash,r.topics,r.data,c.payload->'metadata'->>'totalSupply',c.payload->'metadata'->>'decimals'`
const Tables = `indexer.indexer_raw_logs_v1 r JOIN indexer.indexer_canonical_creations_v1 c ON c.height<=r.height`

type Evidence struct {
	Emitter, Hash    string
	Topics, Data     []byte
	Supply, Decimals string
}

func (e *Evidence) Dest() []any {
	return []any{&e.Emitter, &e.Hash, &e.Topics, &e.Data, &e.Supply, &e.Decimals}
}
func (e Evidence) Point(f accounting.FillV1) (Point, error) {
	ts, err := strconv.ParseInt(f.BlockTimestampSeconds, 10, 64)
	if err != nil || e.Decimals != strconv.Itoa(int(f.Token.Decimals)) {
		return Point{}, accounting.ErrSwapMark
	}
	w, err := accounting.SwapMark(f, ts, e.Emitter, e.Hash, e.Topics, e.Data)
	if err != nil {
		return Point{}, err
	}
	return New(w, e.Supply)
}
func Read(ctx context.Context, tx pgx.Tx, f accounting.FillV1) (Point, error) {
	var e Evidence
	err := tx.QueryRow(ctx, `SELECT `+Columns+` FROM `+Tables+` WHERE r.chain_id=125 AND r.transaction_hash=$1 AND r.log_index=$2::bigint AND r.height=$3::bigint AND r.transaction_index=$4::bigint AND c.pool=$5 AND c.payload->>'token'=$6`, f.Position.TransactionHash, f.Position.LogIndex, f.Position.Height, f.Position.TransactionIndex, f.PoolAddress, f.Token.Address).Scan(e.Dest()...)
	if err != nil {
		return Point{}, err
	}
	return e.Point(f)
}
