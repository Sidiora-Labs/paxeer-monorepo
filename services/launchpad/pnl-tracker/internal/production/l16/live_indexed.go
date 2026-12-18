package l16

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/ethereum/go-ethereum/ethclient"
	"math/big"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/jackc/pgx/v5"
)

// The current stream's typed watermark covers the intervening empty blocks.
// Check each referenced height against the same stream, including the raw
// count, without walking every height since token creation.
func (a *BaselineAuthority) indexedHash(ctx context.Context, tx pgx.Tx, height int64) (string, error) {
	var hash string
	err := tx.QueryRow(ctx, `SELECT c.block_hash FROM indexer.indexer_block_completeness_v1 c
 WHERE c.chain_id=125 AND c.stream_id=$1 AND c.height=$2 AND c.fetch_complete AND c.required_decode_complete
 AND c.raw_count=(SELECT count(*) FROM indexer.indexer_raw_logs_v1 r WHERE r.chain_id=125 AND r.height=c.height)`, a.sourceStream, height).Scan(&hash)
	return hash, err
}

func (a *BaselineAuthority) walletMovements(ctx context.Context, tx pgx.Tx, wallet, token string, from, to int64) ([]movement, error) {
	rows, err := tx.Query(ctx, `SELECT t.transaction_hash,t.log_index,t.height,t.transaction_index,t.block_hash,t.from_address,t.to_address,t.amount_raw,
 r.emitter,r.topics,r.data,c.block_hash
 FROM indexer.indexer_token_transfers_v1 t
 LEFT JOIN indexer.indexer_raw_logs_v1 r ON r.chain_id=t.chain_id AND r.transaction_hash=t.transaction_hash AND r.log_index=t.log_index
 AND r.block_hash=t.block_hash AND r.transaction_index=t.transaction_index AND r.height=t.height
 LEFT JOIN indexer.indexer_block_completeness_v1 c ON c.chain_id=t.chain_id AND c.stream_id=$5 AND c.height=t.height
 AND c.fetch_complete AND c.required_decode_complete AND c.raw_count=(SELECT count(*) FROM indexer.indexer_raw_logs_v1 x WHERE x.chain_id=125 AND x.height=t.height)
 WHERE t.chain_id=125 AND t.token=$1 AND t.height BETWEEN $2 AND $3 AND (t.from_address=$4 OR t.to_address=$4)
 ORDER BY t.height,t.transaction_index,t.log_index LIMIT 1000001`, token, from, to, wallet, a.sourceStream)
	if err != nil {
		return nil, err
	}
	return scanIndexedMovements(rows, token, 1000000)
}

type indexedHistory struct {
	times        map[string]time.Time
	settlements  map[string]receiptSettlement
	completeFrom int64
	untimed      int64
}

// Probe the archive at most once per cooldown during an outage. Only
// classified missing history may use indexed evidence instead of the
// original receipt. Wrong-chain or inconsistent responses always fail.
type archiveHealth struct{ retryAt atomic.Int64 }

func (h *archiveHealth) unavailable() bool {
	return h != nil && time.Now().UnixNano() < h.retryAt.Load()
}
func (h *archiveHealth) observe(ctx context.Context, err error) {
	if h != nil && ctx.Err() == nil && errors.Is(err, context.DeadlineExceeded) {
		h.retryAt.Store(time.Now().Add(30 * time.Second).UnixNano())
	}
}

func historyEvidence[T any](ctx context.Context, s *Service, read func(context.Context, *ethclient.Client) (T, error)) (T, error) {
	result, err := read(ctx, s.authority.rpc)
	if !liveHistoryUnavailable(err) || s.archive.unavailable() {
		return result, err
	}
	bounded, cancel := context.WithTimeout(ctx, 750*time.Millisecond)
	defer cancel()
	chain, e := s.second.ChainID(bounded)
	if e == nil {
		if chain.Cmp(big.NewInt(125)) != 0 {
			return result, delivery.ErrIntegrity
		}
		result, e = read(bounded, s.second)
	}
	s.archive.observe(ctx, e)
	if ctx.Err() == nil && secondaryUnavailable(e) {
		return result, err
	}
	return result, e
}

// Only wallet transactions need receipt evidence. The indexer persists the
// settlement logs and fill time but not gas used. Missing gas is never zero.
func (s *Service) indexedHistory(ctx context.Context, tx pgx.Tx, moves []movement) (indexedHistory, error) {
	out := indexedHistory{times: map[string]time.Time{}, settlements: map[string]receiptSettlement{}}
	seen := map[string]bool{}
	// A pruned undated transfer cuts off only the prefix through that
	// block. Keep every later dated fill and its exact cost.
	for i := len(moves) - 1; i >= 0; i-- {
		m := moves[i]
		if seen[m.TransactionHash] {
			continue
		}
		seen[m.TransactionHash] = true
		logs, fills, err := indexedTransaction(ctx, tx, m)
		if err != nil {
			return out, diagnostic(err, "indexed_transaction", "", m.TransactionHash)
		}
		if len(fills) == 0 {
			if _, ok := out.times[m.BlockHash]; ok {
				continue
			}
			header, e := historyEvidence(ctx, s, func(c context.Context, client *ethclient.Client) (*types.Header, error) {
				return client.HeaderByHash(c, common.HexToHash(m.BlockHash))
			})
			if liveHistoryUnavailable(e) {
				out.untimed = m.Height
				return out, nil
			}
			if e != nil {
				return out, diagnostic(e, "movement_header", "", m.TransactionHash)
			}
			if header.Number == nil || header.Number.Int64() != m.Height || header.Time > 1<<63-1 {
				return out, diagnostic(delivery.ErrIntegrity, "movement_header", "", m.TransactionHash)
			}
			out.times[m.BlockHash] = time.Unix(int64(header.Time), 0).UTC()
			continue
		}
		seconds, e := strconv.ParseInt(fills[0].BlockTimestampSeconds, 10, 64)
		if e != nil || seconds <= 0 {
			return out, diagnostic(delivery.ErrIntegrity, "fill_time", "", m.TransactionHash)
		}
		out.times[m.BlockHash] = time.Unix(seconds, 0).UTC()
		receipt, e := historyEvidence(ctx, s, func(c context.Context, client *ethclient.Client) (*types.Receipt, error) {
			return client.TransactionReceipt(c, common.HexToHash(m.TransactionHash))
		})
		gas := ""
		if liveHistoryUnavailable(e) {
			out.completeFrom = max(out.completeFrom, m.Height+1)
		} else if e != nil {
			return out, diagnostic(e, "receipt_read", "", m.TransactionHash)
		} else {
			raw, err := json.Marshal(receipt)
			if err != nil || receipt == nil || receipt.Status != types.ReceiptStatusSuccessful || receipt.BlockHash != common.HexToHash(m.BlockHash) || receipt.TxHash != common.HexToHash(m.TransactionHash) || receipt.TransactionIndex != uint(m.TransactionIndex) || receipt.BlockNumber == nil || receipt.BlockNumber.Int64() != m.Height || delivery.Hash(raw) != fills[0].Provenance.ReceiptSHA256 || receipt.EffectiveGasPrice == nil || receipt.EffectiveGasPrice.Sign() < 0 {
				return out, diagnostic(delivery.ErrIntegrity, "receipt_evidence", "", m.TransactionHash)
			}
			gas = new(big.Int).Mul(new(big.Int).SetUint64(receipt.GasUsed), receipt.EffectiveGasPrice).String()
			logs = receipt.Logs
		}
		for _, fill := range fills {
			settled, err := settlementFromLogs(fill, fills, logs, gas, false)
			if err != nil {
				return out, diagnostic(err, "fill_transfer_match", "", m.TransactionHash)
			}
			key := m.TransactionHash + ":" + strconv.FormatUint(uint64(settled.tokenMovement.LogIndex), 10)
			if _, ok := out.settlements[key]; ok {
				return out, diagnostic(delivery.ErrIntegrity, "duplicate_settlement", "", m.TransactionHash)
			}
			out.settlements[key] = settled
		}
	}
	return out, nil
}

func indexedTransaction(ctx context.Context, tx pgx.Tx, m movement) ([]*types.Log, []accounting.FillV1, error) {
	rows, err := tx.Query(ctx, `SELECT r.log_index,r.emitter,r.topics,r.data,f.payload,f.source_fact_digest
 FROM indexer.indexer_raw_logs_v1 r LEFT JOIN indexer.indexer_accounting_fills_v1 f USING(chain_id,transaction_hash,log_index)
 WHERE r.chain_id=125 AND r.transaction_hash=$1 AND r.height=$2 AND r.transaction_index=$3 AND r.block_hash=$4
 ORDER BY r.log_index LIMIT 10001`, m.TransactionHash, m.Height, m.TransactionIndex, m.BlockHash)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var logs []*types.Log
	var fills []accounting.FillV1
	for rows.Next() {
		var index uint32
		var emitter string
		var topics []string
		var data, raw []byte
		var digest *string
		if err = rows.Scan(&index, &emitter, &topics, &data, &raw, &digest); err != nil {
			return nil, nil, err
		}
		log := &types.Log{Index: uint(index), Address: common.HexToAddress(emitter), BlockHash: common.HexToHash(m.BlockHash), BlockNumber: uint64(m.Height), TxHash: common.HexToHash(m.TransactionHash), TxIndex: uint(m.TransactionIndex), Data: data}
		for _, topic := range topics {
			log.Topics = append(log.Topics, common.HexToHash(topic))
		}
		logs = append(logs, log)
		if len(logs) > 10000 {
			return nil, nil, unavailable("transaction_log_limit", "", m.TransactionHash)
		}
		if digest == nil {
			continue
		}
		f, e := accounting.DecodeFillV1(raw)
		if e != nil {
			return nil, nil, e
		}
		d, e := accounting.FillDigest(f)
		p := f.Position
		if e != nil || string(d) != *digest || p.ChainID != "125" || p.TransactionHash != m.TransactionHash || p.BlockHash != m.BlockHash || p.Height != strconv.FormatInt(m.Height, 10) || p.TransactionIndex != strconv.FormatUint(uint64(m.TransactionIndex), 10) || p.LogIndex != strconv.FormatUint(uint64(index), 10) || !strings.EqualFold(f.ActualEmitter, emitter) {
			return nil, nil, delivery.ErrIntegrity
		}
		if len(fills) > 0 && (f.Provenance.ReceiptSHA256 != fills[0].Provenance.ReceiptSHA256 || f.Provenance.HeaderSHA256 != fills[0].Provenance.HeaderSHA256 || f.BlockTimestampSeconds != fills[0].BlockTimestampSeconds) {
			return nil, nil, delivery.ErrIntegrity
		}
		fills = append(fills, f)
	}
	return logs, fills, rows.Err()
}

// An unavailable secondary is distinct from an observed mismatch. Leave
// the evidence slot empty when only primary + indexed balance agree.
func (s *Service) secondaryBalance(ctx context.Context, token, wallet string, height int64, hash string, indexed bool) (value string, result error) {
	bounded := ctx
	if indexed {
		if s.archive.unavailable() {
			return "", context.DeadlineExceeded
		}
		var cancel context.CancelFunc
		bounded, cancel = context.WithTimeout(ctx, 750*time.Millisecond)
		defer cancel()
		defer func() { s.archive.observe(ctx, result) }()
	}
	chain, err := s.second.ChainID(bounded)
	if err != nil {
		return "", err
	}
	if chain.Cmp(big.NewInt(125)) != 0 {
		return "", delivery.ErrIntegrity
	}
	_, otherHash, err := reportedHeaderByNumber(bounded, s.second, big.NewInt(height))
	if err != nil {
		return "", err
	}
	if otherHash != hash {
		return "", ErrParity
	}
	second := *s.authority
	second.rpc = s.second
	balance, err := second.observedBalance(bounded, token, wallet, hash)
	if err != nil {
		return "", err
	}
	return balance.String(), nil
}

func secondaryUnavailable(err error) bool {
	return errors.Is(err, context.DeadlineExceeded) || liveHistoryUnavailable(err)
}

func openingState(raw string) Inventory {
	state := Empty()
	if raw != "" {
		state.Unknown = raw
		state.IncompleteRealized = true
	}
	return state
}

func openingBalance(state Inventory, wallet string, moves []movement) (string, error) {
	if state == (Inventory{}) {
		state = Empty()
	}
	values, err := state.values()
	if err != nil {
		return "", err
	}
	balance := add(values[0], values[1])
	for _, m := range moves {
		q, err := Uint256(m.Amount)
		if err != nil {
			return "", err
		}
		if m.To == wallet {
			balance.Add(balance, q)
		}
		if m.From == wallet {
			balance.Sub(balance, q)
		}
		if balance.Sign() < 0 || balance.BitLen() > 256 {
			return "", delivery.ErrIntegrity
		}
	}
	return balance.String(), nil
}

func walletMovementDigest(previous string, moves []movement) (string, error) {
	if previous == "" {
		previous = delivery.Hash([]byte("indexed-wallet-v1"))
	}
	for _, m := range moves {
		raw, err := json.Marshal(m)
		if err != nil {
			return "", err
		}
		previous = delivery.Hash(append([]byte(previous), raw...))
	}
	return previous, nil
}

func openingHeight(s RebuildSnapshot) int64 {
	if s.OpeningUnknownRaw != "" {
		return s.OpeningHeight
	}
	return 0
}

// A gap inside the indexed range is an integrity error. Only a creation
// strictly before the first retained block may use an opening balance.
func (a *BaselineAuthority) firstIndexedHeight(ctx context.Context, tx pgx.Tx) (int64, error) {
	var first int64
	err := tx.QueryRow(ctx, `SELECT height FROM indexer.indexer_block_completeness_v1 WHERE chain_id=125 AND stream_id=$1 ORDER BY height LIMIT 1`, a.sourceStream).Scan(&first)
	return first, err
}

func beforeMovements(balance *big.Int, wallet string, moves []movement) (string, error) {
	value := new(big.Int).Set(balance)
	for i := len(moves) - 1; i >= 0; i-- {
		m := moves[i]
		q, err := Uint256(m.Amount)
		if err != nil {
			return "", err
		}
		if m.To == wallet {
			value.Sub(value, q)
		}
		if m.From == wallet {
			value.Add(value, q)
		}
		if value.Sign() < 0 || value.BitLen() > 256 {
			return "", delivery.ErrIntegrity
		}
	}
	return value.String(), nil
}

// A new empty block cannot change a holding or a pool mark. Recheck the
// watermark periodically even without activity so an active session never
// runs into the snapshot's expiry. New tokens are found by either address.
func walletActivity(ctx context.Context, tx pgx.Tx, wallet string, seeds map[string]RebuildSnapshot, after, head int64) (bool, error) {
	var active bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(
 SELECT 1 FROM indexer.indexer_token_transfers_v1 WHERE chain_id=125 AND from_address=$1 AND height>$2 AND height<=$3
 UNION ALL SELECT 1 FROM indexer.indexer_token_transfers_v1 WHERE chain_id=125 AND to_address=$1 AND height>$2 AND height<=$3
 UNION ALL SELECT 1 FROM unnest($4::text[]) held(token) WHERE EXISTS(
 SELECT 1 FROM indexer.indexer_token_transfers_v1 t WHERE t.token=held.token AND t.height>$2 AND t.height<=$3 AND t.chain_id=125 OFFSET 0))`, wallet, after, head, liveSeedTokens(seeds)).Scan(&active)
	return active, err
}

// A router multicall can buy immediately after the factory seeds the pool.
// Only remove an exact, independently settled buy from the creation proof.
// The original movement is still folded, including its cost and gas.
func verifyReplayCreation(ctx context.Context, tx pgx.Tx, facts creationFacts, token, factory string, settlements map[string]receiptSettlement) error {
	_, err := verifiedCreationSupply(ctx, tx, facts, token, factory, settlements)
	return err
}

func verifiedCreationSupply(ctx context.Context, tx pgx.Tx, facts creationFacts, token, factory string, settlements map[string]receiptSettlement) (*big.Int, error) {
	block := make([]movement, 0, 2)
	var seed movement
	count := 0
	for _, m := range facts.movements {
		if m.Height != facts.height || m.BlockHash != facts.blockHash {
			continue
		}
		if m.TransactionHash != facts.creationTx {
			block = append(block, m)
			continue
		}
		count++
		if count <= 2 {
			block = append(block, m)
			seed = m
			continue
		}
		if m.TransactionIndex != seed.TransactionIndex || m.LogIndex <= seed.LogIndex || m.From != facts.pool || m.To == zeroAddress {
			return nil, unavailable("creation_extra_transfer", token, facts.creationTx)
		}
		key := m.TransactionHash + ":" + strconv.FormatUint(uint64(m.LogIndex), 10)
		settled, ok := settlements[key]
		if !ok {
			// For later holders, the first buyer's receipt is outside the wallet
			// history. Verify against the digest-bound indexed transaction instead.
			logs, fills, err := indexedTransaction(ctx, tx, m)
			if err != nil {
				return nil, diagnostic(err, "creation_transaction", token, facts.creationTx)
			}
			for _, f := range fills {
				if f.Token.Address != token || f.PoolAddress != facts.pool || f.Side != sideBuy {
					continue
				}
				candidate, err := settlementFromLogs(f, fills, logs, "", false)
				if err != nil {
					return nil, diagnostic(err, "creation_settlement", token, facts.creationTx)
				}
				if candidate.tokenMovement == m {
					settled = candidate
					break
				}
			}
		}
		if settled.fill.Token.Address != token || settled.fill.PoolAddress != facts.pool || settled.fill.Side != sideBuy || settled.tokenMovement != m {
			return nil, unavailable("creation_buy_unmatched", token, facts.creationTx)
		}
	}
	return factoryCreationSupply(block, facts.creationTx, factory, facts.pool)
}
