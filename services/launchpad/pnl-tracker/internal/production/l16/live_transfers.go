package l16

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math/big"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/consumerhealth"
	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l17"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting/sourcebootstrap"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// rebuildCreationPath requires the creation block of a rebuilt token to hold
// the same factory creation path fresh baseline capture accepts: the
// SidioraERC20 constructor mint to the SidioraFactory, then the factory's seed
// of exactly that supply to the pool, in the indexed creation transaction.
func rebuildCreationPath(moves []movement, start int64, creationHash, creationTx, factory, pool string) error {
	creation := make([]movement, 0, 2)
	for _, m := range moves {
		if m.Height == start && m.BlockHash == creationHash {
			creation = append(creation, m)
		}
	}
	_, err := factoryCreationSupply(creation, creationTx, factory, pool)
	return err
}

func (s *Service) liveRebuildTx(ctx context.Context, tx pgx.Tx, wallet, token string, end int64) (RebuildSnapshot, error) {
	paged := true
	var snapshot RebuildSnapshot
	if !address.MatchString(wallet) || !address.MatchString(token) || wallet == zeroAddress || token == zeroAddress || end <= 0 {
		return snapshot, unavailable("replay_input", token, "")
	}
	bounded, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	a := s.authority
	var err error
	if err = a.epochGuard(bounded, tx); err != nil {
		return snapshot, err
	}
	partition := "125:" + wallet + ":" + token
	if _, err = tx.Exec(bounded, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, "portfolio:"+a.generation+":"+wallet); err != nil {
		return snapshot, err
	}
	if _, err = tx.Exec(bounded, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, partition); err != nil {
		return snapshot, err
	}
	owner, epoch, err := a.observeSourceLease(bounded, tx)
	if err != nil {
		return snapshot, err
	}
	var start int64
	var creationHash, pool, creationTx string
	if err = tx.QueryRow(bounded, `SELECT height,block_hash,pool,transaction_hash FROM indexer.indexer_canonical_creations_v1 WHERE token=$1`, token).Scan(&start, &creationHash, &pool, &creationTx); err != nil {
		return snapshot, err
	}
	if start <= 0 || end < start || !paged && end-start > 10000 {
		return snapshot, unavailable("creation_range", token, creationTx)
	}
	code, err := a.rpc.CodeAt(bounded, common.HexToAddress(token), big.NewInt(start-1))
	if err != nil {
		return snapshot, err
	}
	if len(code) != 0 {
		return snapshot, unavailable("pre_creation_code", token, creationTx)
	}
	code, err = a.rpc.CodeAtHash(bounded, common.HexToAddress(token), common.HexToHash(creationHash))
	if err != nil {
		return snapshot, err
	}
	if len(code) == 0 {
		return snapshot, unavailable("creation_code_missing", token, creationTx)
	}
	var moves []movement
	var movementDigest, endHash string
	if paged {
		moves, movementDigest, endHash, err = a.liveMovementPages(bounded, tx, token, start, end)
	} else {
		moves, movementDigest, endHash, err = a.verifiedMovements(bounded, tx, token, start, end)
	}
	if err != nil {
		return snapshot, err
	}
	creation, creationReported, err := reportedHeaderByNumber(bounded, a.rpc, big.NewInt(start))
	if err != nil {
		return snapshot, err
	}
	if creationReported != creationHash {
		return snapshot, delivery.ErrIntegrity
	}
	var fills []accounting.FillV1
	cursorHeight, cursorTx, cursorLog := start-1, int64(-1), int64(-1)
	for {
		rows, e := tx.Query(bounded, `SELECT payload,source_fact_digest FROM indexer.indexer_accounting_fills_v1 WHERE (payload->'position'->>'height')::bigint BETWEEN $1 AND $2 AND payload->'token'->>'address'=$3 AND ((payload->'position'->>'height')::bigint,(payload->'position'->>'transactionIndex')::bigint,(payload->'position'->>'logIndex')::bigint)>($4,$5,$6) ORDER BY (payload->'position'->>'height')::bigint,(payload->'position'->>'transactionIndex')::bigint,(payload->'position'->>'logIndex')::bigint LIMIT 10000`, start, end, token, cursorHeight, cursorTx, cursorLog)
		if e != nil {
			return snapshot, e
		}
		count := 0
		for rows.Next() {
			var raw []byte
			var digest string
			if e = rows.Scan(&raw, &digest); e != nil {
				rows.Close()
				return snapshot, e
			}
			fill, de := accounting.DecodeFillV1(raw)
			if de != nil {
				rows.Close()
				return snapshot, de
			}
			d, de := accounting.FillDigest(fill)
			if de != nil || string(d) != digest {
				rows.Close()
				return snapshot, delivery.ErrIntegrity
			}
			fills = append(fills, fill)
			count++
			cursorHeight, e = strconv.ParseInt(fill.Position.Height, 10, 64)
			if e != nil {
				rows.Close()
				return snapshot, e
			}
			cursorTx, e = strconv.ParseInt(fill.Position.TransactionIndex, 10, 64)
			if e != nil {
				rows.Close()
				return snapshot, e
			}
			cursorLog, e = strconv.ParseInt(fill.Position.LogIndex, 10, 64)
			if e != nil {
				rows.Close()
				return snapshot, e
			}
			if len(fills) > 1000000 {
				rows.Close()
				return snapshot, unavailable("fill_limit", token, "")
			}
		}
		e = rows.Err()
		rows.Close()
		if e != nil {
			return snapshot, e
		}
		if count < 10000 {
			break
		}
	}
	settlements := map[string]receiptSettlement{}
	for _, fill := range fills {
		settlement, e := a.liveReceiptSettlement(bounded, tx, fill)
		if e != nil {
			return snapshot, e
		}
		key := settlement.tokenMovement.TransactionHash + ":" + strconv.FormatUint(uint64(settlement.tokenMovement.LogIndex), 10)
		if _, ok := settlements[key]; ok {
			return snapshot, delivery.ErrIntegrity
		}
		settlements[key] = settlement
	}

	if err = verifyReplayCreation(bounded, tx, creationFacts{height: start, blockHash: creationHash, pool: pool, creationTx: creationTx, movements: moves}, token, a.factory, settlements); err != nil {
		return snapshot, err
	}
	contractAddress := common.HexToAddress(token)
	decimalRaw, e := a.rpc.CallContractAtHash(bounded, ethereum.CallMsg{To: &contractAddress, Data: []byte{0x31, 0x3c, 0xe5, 0x67}}, common.HexToHash(endHash))
	if e != nil {
		return snapshot, e
	}
	if len(decimalRaw) != 32 || new(big.Int).SetBytes(decimalRaw).Cmp(big.NewInt(255)) > 0 {
		return snapshot, delivery.ErrIntegrity
	}
	tokenDecimals := int(new(big.Int).SetBytes(decimalRaw).Int64())
	records := make([]EconomicRecord, 0)
	state := Empty()
	last := ""
	headers := map[string]time.Time{}
	gasRecorded := map[string]EconomicRecord{}
	for _, m := range moves {
		if m.From != wallet && m.To != wallet {
			continue
		}
		at, ok := headers[m.BlockHash]
		if !ok {
			h, e := a.rpc.HeaderByHash(bounded, common.HexToHash(m.BlockHash))
			if e != nil {
				return snapshot, e
			}
			if h == nil || h.Number == nil || h.Number.Int64() != m.Height || h.Time > 1<<63-1 {
				return snapshot, delivery.ErrIntegrity
			}
			at = time.Unix(int64(h.Time), 0).UTC()
			headers[m.BlockHash] = at
		}
		key := m.TransactionHash + ":" + strconv.FormatUint(uint64(m.LogIndex), 10)
		var settlement *receiptSettlement
		if found, ok := settlements[key]; ok {
			copy := found
			settlement = &copy
		}
		movementBytes, e := json.Marshal(m)
		if e != nil {
			return snapshot, e
		}
		record, include, e := normalizeMovement(wallet, token, m, settlement, at, delivery.Hash(movementBytes))
		if e != nil {
			return snapshot, e
		}
		if !include {
			continue
		}
		record.TokenDecimals = &tokenDecimals
		record.Leg.Predecessor = last
		if record.GasPAXRaw != "" && record.Leg.Sender == wallet {
			if prior, ok := gasRecorded[m.TransactionHash]; ok {
				if prior.GasPAXRaw != record.GasPAXRaw || prior.BlockHash != record.BlockHash || prior.SourceDigest != record.SourceDigest || prior.Leg.Height != record.Leg.Height || prior.Leg.TransactionIndex != record.Leg.TransactionIndex || !prior.CommittedAt.Equal(record.CommittedAt) {
					return snapshot, delivery.ErrIntegrity
				}
				record.GasPAXRaw = "0"
			} else {
				gasRecorded[m.TransactionHash] = record
			}
		}
		if record.Leg.Kind == sideSell || record.Leg.Kind == movementOutgoing || record.Leg.Kind == movementBurn {
			var allocation Disposal
			state, allocation, e = Dispose(state, record.Leg.Quantity, record.Leg.ActualUSDL)
			record.Allocation = &allocation
		} else {
			state, e = Apply(state, record.Leg)
		}
		if e != nil {
			return snapshot, e
		}
		record.State = state
		last, e = record.Leg.Identity.Key()
		if e != nil {
			return snapshot, e
		}
		records = append(records, record)
		if !paged && len(records) > 10000 || len(records) > 1000000 {
			return snapshot, unavailable("record_limit", token, m.TransactionHash)
		}
	}
	firstBalance, err := a.observedBalance(bounded, token, wallet, endHash)
	if err != nil {
		return snapshot, err
	}
	chain, err := s.second.ChainID(bounded)
	if err != nil {
		return snapshot, err
	}
	if chain.Cmp(big.NewInt(125)) != 0 {
		return snapshot, delivery.ErrIntegrity
	}
	_, otherHash, err := reportedHeaderByNumber(bounded, s.second, big.NewInt(end))
	if err != nil {
		return snapshot, err
	}
	data := append(append([]byte(nil), balanceSelector...), common.LeftPadBytes(common.HexToAddress(wallet).Bytes(), 32)...)
	contract := common.HexToAddress(token)
	rawBalance, err := s.second.CallContractAtHash(bounded, ethereum.CallMsg{To: &contract, Data: data}, common.HexToHash(endHash))
	if err != nil {
		return snapshot, err
	}
	if len(rawBalance) != 32 {
		return snapshot, delivery.ErrIntegrity
	}
	secondBalance := new(big.Int).SetBytes(rawBalance)
	values, err := state.values()
	if err != nil {
		return snapshot, err
	}
	snapshot = RebuildSnapshot{Generation: a.generation, Partition: partition, Algorithm: Algorithm, ReleaseDigest: s.release, CreationHeight: start, Height: end, BlockHash: endHash, MovementDigest: movementDigest, SourceOwner: owner, SourceEpoch: epoch, NodeIDs: s.nodeIDs, NodeBalances: [2]string{firstBalance.String(), secondBalance.String()}, State: state, LastIdentity: last}
	if otherHash != endHash || firstBalance.Cmp(secondBalance) != 0 || firstBalance.Cmp(add(values[0], values[1])) != 0 {
		payload, _ := json.Marshal(snapshot)
		if _, err = tx.Exec(bounded, `INSERT INTO `+a.table("inventory_l16_quarantine_v2")+` (generation,partition,height,block_hash,reason,payload) VALUES ($1,$2,$3,$4,'dual_node_or_inventory_parity',$5) ON CONFLICT DO NOTHING`, a.generation, partition, end, endHash, payload); err != nil {
			return snapshot, err
		}
		if err = a.fenceSourceLease(bounded, tx, owner, epoch); err != nil {
			return snapshot, err
		}
		return snapshot, ErrParity
	}
	endHeader, err := a.rpc.HeaderByHash(bounded, common.HexToHash(endHash))
	if err != nil {
		return snapshot, err
	}
	if endHeader == nil || endHeader.Time > 1<<63-1 || creation.Time > 1<<63-1 {
		return snapshot, delivery.ErrIntegrity
	}
	snapshot.ObservedThrough = time.Unix(int64(endHeader.Time), 0).UTC()
	legs := make([]TimedLeg, len(records))
	for i := range records {
		legs[i] = records[i].TimedLeg
	}
	day := time.Unix(int64(creation.Time), 0).UTC()
	day = time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, time.UTC)
	endDay := time.Unix(int64(endHeader.Time), 0).UTC()
	endDay = time.Date(endDay.Year(), endDay.Month(), endDay.Day(), 0, 0, 0, 0, time.UTC)
	if endDay.Before(day) || endDay.Sub(day) > 3660*24*time.Hour {
		return snapshot, unavailable("checkpoint_range", token, "")
	}
	var previous Checkpoint
	for !day.After(endDay) {
		var cp Checkpoint
		daily := legs
		if paged {
			daily = make([]TimedLeg, 0)
			next := day.AddDate(0, 0, 1)
			for _, entry := range legs {
				if !entry.CommittedAt.Before(day) && entry.CommittedAt.Before(next) {
					daily = append(daily, entry)
				}
			}
		}
		if paged {
			cp, err = RebuildDayPages(bounded, previous, daily, day)
		} else if len(snapshot.Checkpoints) == 0 {
			cp, err = RebuildDay(bounded, Empty(), daily, day, true)
		} else {
			cp, err = ContinueDay(bounded, previous, daily, day)
		}
		if err != nil {
			return snapshot, err
		}
		snapshot.Checkpoints = append(snapshot.Checkpoints, cp)
		previous = cp
		day = day.AddDate(0, 0, 1)
	}
	if previous.State != state {
		return snapshot, delivery.ErrIntegrity
	}
	input, _ := json.Marshal(records)
	snapshot.InputDigest = delivery.Hash(input)
	if err = s.livePersistReplayTx(bounded, tx, snapshot, records); err != nil {
		return snapshot, err
	}
	if err = a.epochGuard(bounded, tx); err != nil {
		return snapshot, err
	}
	if err = a.fenceSourceLease(bounded, tx, owner, epoch); err != nil {
		return snapshot, err
	}
	return snapshot, nil
}

func (s *Service) liveContinueTx(ctx context.Context, tx pgx.Tx, wallet, token string, target int64, seed *RebuildSnapshot, history ...*liveReplayHistory) (RebuildSnapshot, error) {
	snapshot, err := s.liveContinueObservedTx(ctx, tx, wallet, token, target, seed, "", history...)
	if err != nil && !errors.Is(err, errLiveEnrollmentPending) {
		return snapshot, err
	}
	if fenceErr := s.authority.fenceSourceLease(ctx, tx, snapshot.SourceOwner, snapshot.SourceEpoch); fenceErr != nil {
		return snapshot, fenceErr
	}
	return snapshot, err
}

func (s *Service) liveContinueObservedTx(ctx context.Context, tx pgx.Tx, wallet, token string, target int64, seed *RebuildSnapshot, indexedHead string, history ...*liveReplayHistory) (RebuildSnapshot, error) {
	started := time.Now()
	indexed := indexedHead != ""
	end := target
	paged := true
	var snapshot RebuildSnapshot
	if !address.MatchString(wallet) || !address.MatchString(token) || wallet == zeroAddress || token == zeroAddress || end <= 0 {
		return snapshot, unavailable("replay_input", token, "")
	}
	bounded, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	a := s.authority
	var err error
	if err = a.epochGuard(bounded, tx); err != nil {
		return snapshot, diagnostic(err, "epoch_guard", token, "")
	}
	partition := "125:" + wallet + ":" + token
	if _, err = tx.Exec(bounded, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, "portfolio:"+a.generation+":"+wallet); err != nil {
		return snapshot, diagnostic(err, "wallet_lock", token, "")
	}
	if _, err = tx.Exec(bounded, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, partition); err != nil {
		return snapshot, diagnostic(err, "partition_lock", token, "")
	}
	owner, epoch, err := a.observeSourceLease(bounded, tx)
	if err != nil {
		return snapshot, diagnostic(err, "source_lease", token, "")
	}
	var start, creationTime int64
	var creationHash, pool, creationTx, indexedFactory string
	if err = tx.QueryRow(bounded, `SELECT height,block_hash,pool,transaction_hash,factory,COALESCE((payload->>'blockTimestampSeconds')::bigint,0) FROM indexer.indexer_canonical_creations_v1 WHERE token=$1`, token).Scan(&start, &creationHash, &pool, &creationTx, &indexedFactory, &creationTime); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return snapshot, diagnostic(err, "creation_missing", token, "")
		}
		return snapshot, diagnostic(err, "creation_lookup", token, "")
	}
	if start <= 0 || end < start || !paged && end-start > 10000 {
		return snapshot, unavailable("creation_range", token, creationTx)
	}
	creation, err := sourcebootstrap.CanonicalCreation(bounded, tx, a.sourceStream, pool)
	var floor int64
	if indexed && errors.Is(err, pgx.ErrNoRows) {
		floor, err = a.firstIndexedHeight(bounded, tx)
		if err == nil {
			if floor <= start || floor > target {
				return snapshot, diagnostic(delivery.ErrIntegrity, "creation_floor", token, creationTx)
			}
			// The creation projection survives the historical raw-log boundary.
			creation = sourcebootstrap.Creation{Height: start, BlockHash: creationHash, TransactionHash: creationTx, Factory: indexedFactory}
		}
	}
	if err != nil {
		return snapshot, diagnostic(err, "canonical_creation", token, creationTx)
	}
	if creation.Height != start || creation.BlockHash != creationHash || creation.TransactionHash != creationTx || strings.ToLower(creation.Factory) != a.factory {
		return snapshot, diagnostic(delivery.ErrIntegrity, "creation_binding", token, creationTx)
	}
	bindingRaw, err := json.Marshal(struct {
		Creation                        sourcebootstrap.Creation
		Token, Pool, Algorithm, Release string
	}{creation, token, pool, Algorithm, s.release})
	if err != nil {
		return snapshot, diagnostic(err, "creation_encoding", token, creationTx)
	}
	if seed != nil && seed.CreationHeight != start {
		seed = nil
	}
	if indexed {
		bindingRaw = append(bindingRaw, []byte(":indexed-wallet-v1")...)
	}
	progress, progressPartition, err := s.readLiveProgressTx(bounded, tx, partition, delivery.Hash(bindingRaw), seed)
	if err != nil {
		return snapshot, diagnostic(err, "replay_progress", token, creationTx)
	}
	if indexed {
		if creationTime <= 0 && floor == 0 {
			return snapshot, diagnostic(delivery.ErrIntegrity, "creation_time", token, creationTx)
		}
		progress.CreationTime = uint64(creationTime)
	} else if progress.Snapshot.Height == 0 {
		creationHeader, reported, e := a.liveHeaderByNumber(bounded, start)
		if e != nil {
			return snapshot, diagnostic(e, "creation_header", token, creationTx)
		}
		if reported != creationHash || creationHeader.Time > 1<<63-1 {
			return snapshot, diagnostic(delivery.ErrIntegrity, "creation_header", token, creationTx)
		}
		progress.CreationTime = creationHeader.Time
	}
	progress.Snapshot.CreationHeight = start
	targetHeader, targetHash, err := a.liveHeaderByNumber(bounded, target)
	progress.TargetHash = targetHash
	if err != nil {
		return snapshot, diagnostic(err, "target_header", token, "")
	}
	if indexed && targetHash != indexedHead {
		return snapshot, diagnostic(delivery.ErrIntegrity, "target_hash", token, "")
	}
	if seed != nil && progress.Snapshot.Height == seed.Height {
		progress.Snapshot.State = seed.State
		progress.Snapshot.LastIdentity = seed.LastIdentity
	}
	from := start
	if progress.Snapshot.Height > 0 && progress.Snapshot.Height >= floor {
		var priorHash string
		var e error
		if indexed {
			priorHash, e = a.indexedHash(bounded, tx, progress.Snapshot.Height)
		} else {
			_, priorHash, e = a.liveHeaderByNumber(bounded, progress.Snapshot.Height)
		}
		if e != nil {
			return snapshot, diagnostic(e, "prior_header", token, "")
		}
		if priorHash != progress.Snapshot.BlockHash {
			return progress.Snapshot, diagnostic(ErrParity, "prior_hash", token, "")
		}
		from = progress.Snapshot.Height + 1
	}
	if from > target {
		if progress.Snapshot.Height != target {
			return snapshot, diagnostic(delivery.ErrIntegrity, "target_binding", token, "")
		}
		progress.Snapshot.SourceOwner, progress.Snapshot.SourceEpoch = owner, epoch
		if err = liveHistoryResult(progress.Snapshot, progress.Records, history); err != nil {
			return snapshot, diagnostic(err, "replay_history", token, "")
		}
		return progress.Snapshot, nil
	}
	var moves []movement
	var movementDigest, endHash string
	settlements := map[string]receiptSettlement{}
	headers := map[string]time.Time{}
	completeFrom := progress.Snapshot.CompleteFromHeight
	opening := progress.Snapshot.OpeningUnknownRaw
	openingAt := progress.Snapshot.OpeningHeight
	if indexed {
		missingPrefix := from < floor
		if missingPrefix {
			from = floor
		}
		moves, err = a.walletMovements(bounded, tx, wallet, token, from, end)
		if err != nil {
			return snapshot, diagnostic(err, "indexed_movements", token, "")
		}
		evidence, e := s.indexedHistory(bounded, tx, moves)
		if e != nil {
			return snapshot, diagnostic(e, "indexed_history", token, "")
		}
		headers, settlements = evidence.times, evidence.settlements
		completeFrom = max(completeFrom, evidence.completeFrom)
		endHash = targetHash
		priorDigest := progress.Snapshot.MovementDigest
		if progress.Snapshot.Height > 0 && !progress.Snapshot.WalletMovements {
			previous, e := a.walletMovements(bounded, tx, wallet, token, start, progress.Snapshot.Height)
			if e != nil {
				return snapshot, diagnostic(e, "prior_movements", token, "")
			}
			priorDigest, e = walletMovementDigest("", previous)
			if e != nil {
				return snapshot, diagnostic(e, "prior_digest", token, "")
			}
		}
		movementDigest, err = walletMovementDigest(priorDigest, moves)
		if err != nil {
			return snapshot, diagnostic(err, "movement_digest", token, "")
		}
		if missingPrefix || evidence.untimed > 0 {
			openingAt = max(floor-1, evidence.untimed)
			split := sort.Search(len(moves), func(i int) bool { return moves[i].Height > openingAt })
			if missingPrefix {
				balance, e := a.observedBalance(bounded, token, wallet, endHash)
				if e != nil {
					return snapshot, diagnostic(e, "opening_balance", token, "")
				}
				opening, err = beforeMovements(balance, wallet, moves[split:])
			} else {
				opening, err = openingBalance(progress.Snapshot.State, wallet, moves[:split])
			}
			if err != nil {
				return snapshot, diagnostic(err, "opening_replay", token, "")
			}
			completeFrom = max(completeFrom, openingAt+1)
			moves = moves[split:]
			since := targetHeader.Time
			if len(moves) > 0 {
				since = uint64(headers[moves[0].BlockHash].Unix())
			}
			progress = liveReplayProgress{CreationTime: since, TargetHash: targetHash}
		}
	} else {
		// Enrollment ends each transaction on a creation-aligned movement page.
		{
			limit := start + ((from-start)/10000+liveEnrollmentPages)*10000 - 1
			if end > limit {
				end = limit
			}
		}

		for pageFrom := from; pageFrom <= end; {
			pageEnd := start + ((pageFrom-start)/10000+1)*10000 - 1
			if pageEnd > end {
				pageEnd = end
			}
			page, digest, pageHash, e := a.liveMovementPages(bounded, tx, token, pageFrom, pageEnd, &progress)
			if e != nil {
				return snapshot, e
			}
			if len(moves)+len(page) > 1000000 {
				return snapshot, unavailable("movement_limit", token, "")
			}
			moves = append(moves, page...)
			movementDigest, endHash = digest, pageHash
			if pageEnd == end || time.Since(started) > liveEnrollmentPageTime {
				end = pageEnd
				break
			}
			pageFrom = pageEnd + 1
		}
		var fills []accounting.FillV1
		cursorHeight, cursorTx, cursorLog := from-1, int64(-1), int64(-1)
		for {
			rows, e := tx.Query(bounded, `SELECT payload,source_fact_digest FROM indexer.indexer_accounting_fills_v1 WHERE (payload->'position'->>'height')::bigint BETWEEN $1 AND $2 AND payload->'token'->>'address'=$3 AND ((payload->'position'->>'height')::bigint,(payload->'position'->>'transactionIndex')::bigint,(payload->'position'->>'logIndex')::bigint)>($4,$5,$6) ORDER BY (payload->'position'->>'height')::bigint,(payload->'position'->>'transactionIndex')::bigint,(payload->'position'->>'logIndex')::bigint LIMIT 10000`, from, end, token, cursorHeight, cursorTx, cursorLog)
			if e != nil {
				return snapshot, e
			}
			count := 0
			for rows.Next() {
				var raw []byte
				var digest string
				if e = rows.Scan(&raw, &digest); e != nil {
					rows.Close()
					return snapshot, e
				}
				fill, de := accounting.DecodeFillV1(raw)
				if de != nil {
					rows.Close()
					return snapshot, de
				}
				d, de := accounting.FillDigest(fill)
				if de != nil || string(d) != digest {
					rows.Close()
					return snapshot, delivery.ErrIntegrity
				}
				fills = append(fills, fill)
				count++
				cursorHeight, e = strconv.ParseInt(fill.Position.Height, 10, 64)
				if e != nil {
					rows.Close()
					return snapshot, e
				}
				cursorTx, e = strconv.ParseInt(fill.Position.TransactionIndex, 10, 64)
				if e != nil {
					rows.Close()
					return snapshot, e
				}
				cursorLog, e = strconv.ParseInt(fill.Position.LogIndex, 10, 64)
				if e != nil {
					rows.Close()
					return snapshot, e
				}
				if len(fills) > 1000000 {
					rows.Close()
					return snapshot, unavailable("fill_limit", token, "")
				}
			}
			e = rows.Err()
			rows.Close()
			if e != nil {
				return snapshot, e
			}
			if count < 10000 {
				break
			}
		}

		for _, fill := range fills {
			settlement, e := a.liveReceiptSettlement(bounded, tx, fill)
			if e != nil {
				return snapshot, e
			}
			key := settlement.tokenMovement.TransactionHash + ":" + strconv.FormatUint(uint64(settlement.tokenMovement.LogIndex), 10)
			if _, ok := settlements[key]; ok {
				return snapshot, delivery.ErrIntegrity
			}
			settlements[key] = settlement
		}

	}
	if from == start {
		facts := creationFacts{height: start, blockHash: creationHash, pool: pool, creationTx: creationTx, movements: moves}
		if indexed {
			creationBlock, e := a.creationFacts(bounded, tx, token)
			if e != nil {
				return snapshot, diagnostic(e, "creation_evidence", token, creationTx)
			}
			if creationBlock.height != start || creationBlock.blockHash != creationHash || creationBlock.pool != pool || creationBlock.creationTx != creationTx {
				return snapshot, diagnostic(delivery.ErrIntegrity, "creation_binding", token, creationTx)
			}
			facts.movements = creationBlock.movements
		}
		if err = verifyReplayCreation(bounded, tx, facts, token, a.factory, settlements); err != nil {
			return snapshot, diagnostic(err, "creation_path", token, creationTx)
		}
	}
	contractAddress := common.HexToAddress(token)
	decimalRaw, e := a.rpc.CallContractAtHash(bounded, ethereum.CallMsg{To: &contractAddress, Data: []byte{0x31, 0x3c, 0xe5, 0x67}}, common.HexToHash(progress.TargetHash))
	if e != nil {
		return snapshot, diagnostic(e, "token_decimals", token, "")
	}
	if len(decimalRaw) != 32 || new(big.Int).SetBytes(decimalRaw).Cmp(big.NewInt(255)) > 0 {
		return snapshot, diagnostic(delivery.ErrIntegrity, "token_decimals", token, "")
	}
	tokenDecimals := int(new(big.Int).SetBytes(decimalRaw).Int64())
	records := make([]EconomicRecord, 0)
	state := progress.Snapshot.State
	if progress.Snapshot.Height == 0 {
		state = openingState(opening)
	}
	last := progress.Snapshot.LastIdentity

	gasRecorded := map[string]EconomicRecord{}
	for _, m := range moves {
		if m.From != wallet && m.To != wallet {
			continue
		}
		at, ok := headers[m.BlockHash]
		if !ok {
			h, e := a.liveHeaderByHash(bounded, common.HexToHash(m.BlockHash))
			if e != nil {
				return snapshot, diagnostic(e, "movement_header", token, m.TransactionHash)
			}
			if h == nil || h.Number == nil || h.Number.Int64() != m.Height || h.Time > 1<<63-1 {
				return snapshot, diagnostic(delivery.ErrIntegrity, "movement_header", token, m.TransactionHash)
			}
			at = time.Unix(int64(h.Time), 0).UTC()
			headers[m.BlockHash] = at
		}
		key := m.TransactionHash + ":" + strconv.FormatUint(uint64(m.LogIndex), 10)
		var settlement *receiptSettlement
		if found, ok := settlements[key]; ok {
			copy := found
			settlement = &copy
		}
		movementBytes, e := json.Marshal(m)
		if e != nil {
			return snapshot, diagnostic(e, "movement_encoding", token, m.TransactionHash)
		}
		record, include, e := normalizeMovement(wallet, token, m, settlement, at, delivery.Hash(movementBytes))
		if e != nil {
			return snapshot, diagnostic(e, "movement_normalization", token, m.TransactionHash)
		}
		if !include {
			continue
		}
		record.TokenDecimals = &tokenDecimals
		record.Leg.Predecessor = last
		if record.GasPAXRaw != "" && record.Leg.Sender == wallet {
			if prior, ok := gasRecorded[m.TransactionHash]; ok {
				if prior.GasPAXRaw != record.GasPAXRaw || prior.BlockHash != record.BlockHash || prior.SourceDigest != record.SourceDigest || prior.Leg.Height != record.Leg.Height || prior.Leg.TransactionIndex != record.Leg.TransactionIndex || !prior.CommittedAt.Equal(record.CommittedAt) {
					return snapshot, diagnostic(delivery.ErrIntegrity, "gas_evidence", token, m.TransactionHash)
				}
				record.GasPAXRaw = "0"
			} else {
				gasRecorded[m.TransactionHash] = record
			}
		}
		if record.Leg.Kind == sideSell || record.Leg.Kind == movementOutgoing || record.Leg.Kind == movementBurn {
			var allocation Disposal
			state, allocation, e = Dispose(state, record.Leg.Quantity, record.Leg.ActualUSDL)
			record.Allocation = &allocation
		} else {
			state, e = Apply(state, record.Leg)
		}
		if e != nil {
			return snapshot, diagnostic(e, "inventory_fold", token, m.TransactionHash)
		}
		record.State = state
		last, e = record.Leg.Identity.Key()
		if e != nil {
			return snapshot, diagnostic(e, "leg_identity", token, m.TransactionHash)
		}
		records = append(records, record)
		if !paged && len(records) > 10000 || len(records) > 1000000 {
			return snapshot, unavailable("record_limit", token, m.TransactionHash)
		}
	}
	allRecords := append(progress.Records, records...)
	if len(allRecords) > 1000000 {
		return snapshot, unavailable("history_limit", token, "")
	}
	snapshot = RebuildSnapshot{Generation: a.generation, Partition: partition, Algorithm: Algorithm, ReleaseDigest: s.release, CreationHeight: start, Height: end, BlockHash: endHash, MovementDigest: movementDigest, SourceOwner: owner, SourceEpoch: epoch, NodeIDs: s.nodeIDs, State: state, LastIdentity: last}
	snapshot.WalletMovements = indexed
	snapshot.CompleteFromHeight = completeFrom
	snapshot.OpeningUnknownRaw = opening
	snapshot.OpeningHeight = openingAt
	endHeader := targetHeader
	if !indexed || end != target {
		endHeader, err = a.liveHeaderByHash(bounded, common.HexToHash(endHash))
	}
	if err != nil {
		return snapshot, diagnostic(err, "end_header", token, "")
	}
	if endHeader == nil || endHeader.Number == nil || endHeader.Number.Int64() != end || endHeader.Time > 1<<63-1 {
		return snapshot, diagnostic(delivery.ErrIntegrity, "end_hash", token, "")
	}
	snapshot.ObservedThrough = time.Unix(int64(endHeader.Time), 0).UTC()
	if err = liveCheckpoints(bounded, &snapshot, &progress, records); err != nil {
		return snapshot, diagnostic(err, "checkpoints", token, "")
	}
	snapshot.InputDigest, err = liveRecordDigest(&progress, records)
	if err != nil {
		return snapshot, diagnostic(err, "record_digest", token, "")
	}
	progress.Snapshot, progress.Records = snapshot, allRecords
	if err = s.liveArchiveRecordsTx(bounded, tx, snapshot, records); err != nil {
		return snapshot, diagnostic(err, "archive_records", token, "")
	}
	if end < target {
		finalOwner, finalEpoch, e := a.observeSourceLease(bounded, tx)
		if e != nil {
			return snapshot, e
		}
		if finalOwner != owner || finalEpoch != epoch {
			return snapshot, delivery.ErrLease
		}
		if err = s.writeLiveProgressTx(bounded, tx, progressPartition, progress); err != nil {
			return snapshot, err
		}
		if err = a.epochGuard(bounded, tx); err != nil {
			return snapshot, err
		}
		return snapshot, errLiveEnrollmentPending
	}
	firstBalance, err := a.observedBalance(bounded, token, wallet, endHash)
	if err != nil {
		return snapshot, diagnostic(err, "primary_balance", token, "")
	}
	secondBalance, secondErr := s.secondaryBalance(bounded, token, wallet, end, endHash, indexed)
	if secondErr != nil && !errors.Is(secondErr, ErrParity) {
		if !indexed || bounded.Err() != nil || !secondaryUnavailable(secondErr) {
			return snapshot, diagnostic(secondErr, "secondary_evidence", token, "")
		}
		snapshot.NodeIDs[1] = ""
	}
	values, err := state.values()
	if err != nil {
		return snapshot, diagnostic(err, "inventory_state", token, "")
	}
	snapshot.NodeBalances = [2]string{firstBalance.String(), secondBalance}
	if errors.Is(secondErr, ErrParity) || secondBalance != "" && firstBalance.String() != secondBalance || firstBalance.Cmp(add(values[0], values[1])) != 0 {
		payload, _ := json.Marshal(snapshot)
		if _, err = tx.Exec(bounded, `INSERT INTO `+a.table("inventory_l16_quarantine_v2")+` (generation,partition,height,block_hash,reason,payload) VALUES ($1,$2,$3,$4,'dual_node_or_inventory_parity',$5) ON CONFLICT DO NOTHING`, a.generation, partition, end, endHash, payload); err != nil {
			return snapshot, diagnostic(err, "quarantine_write", token, "")
		}
		reason := "balance_parity"
		if errors.Is(secondErr, ErrParity) || secondBalance != "" && firstBalance.String() != secondBalance {
			reason = "secondary_disagreement"
		}
		return snapshot, diagnostic(ErrParity, reason, token, "")
	}
	progress.Snapshot = snapshot
	if err = s.writeLiveProgressTx(bounded, tx, progressPartition, progress); err != nil {
		return snapshot, diagnostic(err, "progress_write", token, "")
	}
	finalOwner, finalEpoch, err := a.observeSourceLease(bounded, tx)
	if err != nil {
		return snapshot, diagnostic(err, "source_lease", token, "")
	}
	if finalOwner != owner || finalEpoch != epoch {
		return snapshot, diagnostic(delivery.ErrLease, "source_epoch", token, "")
	}
	if err = s.liveArchiveRecordsTx(bounded, tx, snapshot, records); err != nil {
		return snapshot, diagnostic(err, "archive_records", token, "")
	}
	if err = a.epochGuard(bounded, tx); err != nil {
		return snapshot, diagnostic(err, "epoch_guard", token, "")
	}
	if err = liveHistoryResult(snapshot, allRecords, history); err != nil {
		return snapshot, diagnostic(err, "replay_history", token, "")
	}
	return snapshot, nil
}

func (a *BaselineAuthority) liveMovementPages(ctx context.Context, tx pgx.Tx, token string, start, end int64, continuing ...*liveReplayProgress) ([]movement, string, string, error) {
	all := []movement{}
	proofs := []string{}
	var progress *liveReplayProgress
	if len(continuing) > 0 {
		progress = continuing[0]
		proofs = append(proofs, progress.PageProofs...)
	}
	lastHash := ""
	for from := start; from <= end; {
		to := from + 9999
		if progress != nil {
			to = progress.Snapshot.CreationHeight + ((from-progress.Snapshot.CreationHeight)/10000+1)*10000 - 1
		}

		if to > end {
			to = end
		}
		blocks, e := a.coverage(ctx, tx, from, to)
		if e != nil {
			return nil, "", "", e
		}
		chain, e := a.rpc.ChainID(ctx)
		if e != nil {
			return nil, "", "", e
		}
		if chain.Cmp(big.NewInt(125)) != 0 {
			return nil, "", "", delivery.ErrIntegrity
		}
		logs, e := a.liveTransferLogs(ctx, token, from, to)
		if e != nil {
			return nil, "", "", e
		}
		sort.Slice(logs, func(i, j int) bool {
			x, y := logs[i], logs[j]
			if x.BlockNumber != y.BlockNumber {
				return x.BlockNumber < y.BlockNumber
			}
			if x.TxIndex != y.TxIndex {
				return x.TxIndex < y.TxIndex
			}
			return x.Index < y.Index
		})
		rpcMoves := make([]movement, len(logs))
		for i, log := range logs {
			m, e := decodeTransfer(log)
			if e != nil || strings.ToLower(log.Address.Hex()) != token || blocks[m.Height] != m.BlockHash {
				return nil, "", "", delivery.ErrIntegrity
			}
			if i > 0 && m.Height == rpcMoves[i-1].Height && m.LogIndex <= rpcMoves[i-1].LogIndex {
				return nil, "", "", delivery.ErrIntegrity
			}
			rpcMoves[i] = m
		}
		cursorHeight, cursorTx, cursorLog := from-1, int64(-1), int64(-1)
		offset := 0
		for {
			rows, e := tx.Query(ctx, `SELECT t.transaction_hash,t.log_index,t.height,t.transaction_index,t.block_hash,t.from_address,t.to_address,t.amount_raw,r.emitter,r.topics,r.data FROM indexer.indexer_token_transfers_v1 t JOIN indexer.indexer_raw_logs_v1 r ON r.chain_id=t.chain_id AND r.transaction_hash=t.transaction_hash AND r.log_index=t.log_index WHERE t.chain_id=125 AND t.token=$1 AND t.height BETWEEN $2 AND $3 AND (t.height,t.transaction_index,t.log_index)>($4,$5,$6) ORDER BY t.height,t.transaction_index,t.log_index LIMIT 10000`, token, from, to, cursorHeight, cursorTx, cursorLog)
			if e != nil {
				return nil, "", "", e
			}
			count := 0
			for rows.Next() {
				var m movement
				var logIndex, txIndex int64
				var emitter string
				var topicRaw, data []byte
				if e = rows.Scan(&m.TransactionHash, &logIndex, &m.Height, &txIndex, &m.BlockHash, &m.From, &m.To, &m.Amount, &emitter, &topicRaw, &data); e != nil {
					rows.Close()
					return nil, "", "", e
				}
				if m.Height < 0 || logIndex < 0 || logIndex > 1<<32-1 || txIndex < 0 || txIndex > 1<<32-1 || emitter != token {
					rows.Close()
					return nil, "", "", delivery.ErrIntegrity
				}
				m.LogIndex = uint32(logIndex)
				m.TransactionIndex = uint32(txIndex)
				var topics []string
				if e = json.Unmarshal(topicRaw, &topics); e != nil {
					rows.Close()
					return nil, "", "", e
				}
				if len(topics) != 3 {
					rows.Close()
					return nil, "", "", delivery.ErrIntegrity
				}
				log := types.Log{Address: common.HexToAddress(emitter), Topics: []common.Hash{common.HexToHash(topics[0]), common.HexToHash(topics[1]), common.HexToHash(topics[2])}, Data: data, BlockNumber: uint64(m.Height), TxHash: common.HexToHash(m.TransactionHash), TxIndex: uint(m.TransactionIndex), BlockHash: common.HexToHash(m.BlockHash), Index: uint(m.LogIndex)}
				decoded, de := decodeTransfer(log)
				if de != nil || decoded != m || offset >= len(rpcMoves) || rpcMoves[offset] != m {
					rows.Close()
					return nil, "", "", delivery.ErrIntegrity
				}
				offset++
				count++
				cursorHeight, cursorTx, cursorLog = m.Height, txIndex, logIndex
			}
			e = rows.Err()
			rows.Close()
			if e != nil {
				return nil, "", "", e
			}
			if count < 10000 {
				break
			}
		}
		if offset != len(rpcMoves) {
			return nil, "", "", delivery.ErrGap
		}
		if len(all)+len(rpcMoves) > 1000000 {
			return nil, "", "", unavailable("movement_limit", token, "")
		}
		_, reportedTo, e := a.liveHeaderByNumber(ctx, to)
		if e != nil {
			return nil, "", "", e
		}
		if reportedTo != blocks[to] {
			return nil, "", "", delivery.ErrIntegrity
		}
		pageMoves := rpcMoves
		if progress != nil && len(progress.OpenPageMoves) > 0 {
			pageMoves = append(append([]movement{}, progress.OpenPageMoves...), rpcMoves...)
		}
		raw, e := json.Marshal(pageMoves)
		if e != nil {
			return nil, "", "", e
		}
		if progress != nil {
			pageEnd := progress.Snapshot.CreationHeight + ((from-progress.Snapshot.CreationHeight)/10000+1)*10000 - 1
			progress.OpenPageMoves = nil
			if to < pageEnd {
				progress.OpenPageMoves = pageMoves
			} else {
				proofs = append(proofs, delivery.Hash(raw))
			}
		} else {
			proofs = append(proofs, delivery.Hash(raw))
		}
		all = append(all, rpcMoves...)
		lastHash = blocks[to]
		if to == end {
			break
		}
		from = to + 1
	}
	if progress != nil {
		progress.PageProofs = append([]string{}, proofs...)
		if progress.OpenPageMoves != nil {
			raw, e := json.Marshal(progress.OpenPageMoves)
			if e != nil {
				return nil, "", "", e
			}
			proofs = append(proofs, delivery.Hash(raw))
		}
	}
	raw, e := json.Marshal(proofs)
	if e != nil {
		return nil, "", "", e
	}
	return all, delivery.Hash(raw), lastHash, nil
}

func (a *BaselineAuthority) liveTransferLogs(ctx context.Context, token string, from, to int64) ([]types.Log, error) {
	if to-from >= liveLogRangeBlocks {
		logs := []types.Log{}
		for start := from; start <= to; {
			end := to
			if to-start >= liveLogRangeBlocks {
				end = start + liveLogRangeBlocks - 1
			}
			page, err := a.liveTransferLogs(ctx, token, start, end)
			if err != nil {
				return nil, err
			}
			if len(logs)+len(page) > 1000000 {
				return nil, unavailable("log_page_limit", token, "")
			}
			logs = append(logs, page...)
			if end == to {
				break
			}
			start = end + 1
		}
		return logs, nil
	}
	logs, e := liveRead(ctx, a, func(client *ethclient.Client) ([]types.Log, error) {
		return client.FilterLogs(ctx, ethereum.FilterQuery{FromBlock: big.NewInt(from), ToBlock: big.NewInt(to), Addresses: []common.Address{common.HexToAddress(token)}, Topics: [][]common.Hash{{transferTopic}}})
	})
	if e == nil && len(logs) <= 10000 {
		return logs, nil
	}
	if errors.Is(e, delivery.ErrIntegrity) {
		return nil, e
	}
	if from < to {
		middle := from + (to-from)/2
		left, e := a.liveTransferLogs(ctx, token, from, middle)
		if e != nil {
			return nil, e
		}
		right, e := a.liveTransferLogs(ctx, token, middle+1, to)
		if e != nil {
			return nil, e
		}
		if len(left)+len(right) > 1000000 {
			return nil, unavailable("log_split_limit", token, "")
		}
		return append(left, right...), nil
	}
	block, e := liveRead(ctx, a, func(client *ethclient.Client) (reportedBlock, error) {
		return reportedBlockByNumber(ctx, client, big.NewInt(from))
	})
	if e != nil {
		return nil, e
	}
	result := []types.Log{}
	for index, transaction := range block.Transactions {
		receipt, e := liveRead(ctx, a, func(client *ethclient.Client) (*types.Receipt, error) {
			return client.TransactionReceipt(ctx, transaction)
		})
		if e != nil {
			return nil, e
		}
		if receipt == nil || receipt.TxHash != transaction || receipt.BlockHash != block.Hash || receipt.BlockNumber == nil || receipt.BlockNumber.Int64() != from || int(receipt.TransactionIndex) != index {
			return nil, delivery.ErrIntegrity
		}
		for _, log := range receipt.Logs {
			if log == nil {
				return nil, delivery.ErrIntegrity
			}
			if strings.ToLower(log.Address.Hex()) == token && len(log.Topics) > 0 && log.Topics[0] == transferTopic {
				if log.TxHash != receipt.TxHash || log.BlockHash != block.Hash || int(log.TxIndex) != index {
					return nil, delivery.ErrIntegrity
				}
				result = append(result, *log)
				if len(result) > 1000000 {
					return nil, unavailable("receipt_log_limit", token, "")
				}
			}
		}
	}
	return result, nil
}

func (a *BaselineAuthority) liveReceiptSettlement(ctx context.Context, tx pgx.Tx, fill accounting.FillV1) (receiptSettlement, error) {
	var result receiptSettlement
	if e := accounting.ValidateFillV1(fill); e != nil {
		return result, e
	}
	receipt, e := liveRead(ctx, a, func(client *ethclient.Client) (*types.Receipt, error) {
		return client.TransactionReceipt(ctx, common.HexToHash(fill.Position.TransactionHash))
	})
	if e != nil {
		return result, e
	}
	if receipt == nil || receipt.Status != types.ReceiptStatusSuccessful || receipt.BlockNumber == nil || receipt.BlockNumber.String() != fill.Position.Height || strings.ToLower(receipt.BlockHash.Hex()) != fill.Position.BlockHash || strings.ToLower(receipt.TxHash.Hex()) != fill.Position.TransactionHash || strconv.FormatUint(uint64(receipt.TransactionIndex), 10) != fill.Position.TransactionIndex {
		return result, delivery.ErrIntegrity
	}
	raw, e := json.Marshal(receipt)
	if e != nil {
		return result, e
	}
	if delivery.Hash(raw) != fill.Provenance.ReceiptSHA256 {
		return result, delivery.ErrIntegrity
	}
	header, e := a.liveHeaderByHash(ctx, receipt.BlockHash)
	if e != nil {
		return result, e
	}
	if header == nil || strconv.FormatUint(header.Time, 10) != fill.BlockTimestampSeconds {
		return result, delivery.ErrIntegrity
	}
	headerDigest, e := receiptHeaderDigest(header)
	if e != nil {
		return result, e
	}
	if headerDigest != fill.Provenance.HeaderSHA256 {
		return result, delivery.ErrIntegrity
	}
	rows, e := tx.Query(ctx, `SELECT payload,source_fact_digest FROM indexer.indexer_accounting_fills_v1 WHERE payload->'position'->>'transactionHash'=$1 ORDER BY (payload->'position'->>'logIndex')::bigint LIMIT 10001`, fill.Position.TransactionHash)
	if e != nil {
		return result, e
	}
	fills := []accounting.FillV1{}
	for rows.Next() {
		var raw []byte
		var digest string
		if e = rows.Scan(&raw, &digest); e != nil {
			rows.Close()
			return result, e
		}
		f, de := accounting.DecodeFillV1(raw)
		if de != nil {
			rows.Close()
			return result, de
		}
		actual, de := accounting.FillDigest(f)
		if de != nil || string(actual) != digest || f.Position.ChainID != fill.Position.ChainID || f.Position.Height != fill.Position.Height || f.Position.TransactionHash != fill.Position.TransactionHash || f.Position.BlockHash != fill.Position.BlockHash || f.Position.TransactionIndex != fill.Position.TransactionIndex || f.Provenance.ReceiptSHA256 != fill.Provenance.ReceiptSHA256 || f.Provenance.HeaderSHA256 != fill.Provenance.HeaderSHA256 {
			rows.Close()
			return result, delivery.ErrIntegrity
		}
		fills = append(fills, f)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return result, e
	}
	if len(fills) == 0 || len(fills) > 10000 {
		return result, ErrCostAllocationUnavailable
	}
	return receiptSettlementForFills(fill, fills, receipt, false)
}

const LiveTransfersDDL = `CREATE TABLE inventory_l16_live_owners_v1 (
 wallet text PRIMARY KEY CHECK(wallet ~ '^0x[0-9a-f]{40}$'),account_id text NOT NULL,session_id text NOT NULL,auth_epoch bigint NOT NULL CHECK(auth_epoch>=0),proof_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,
 accepted_height bigint NOT NULL DEFAULT 0 CHECK(accepted_height>=0),accepted_hash text,accepted_snapshot uuid REFERENCES portfolio_snapshots(id),source_digest text,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),last_attempt_at timestamptz NOT NULL DEFAULT 'epoch',cancelled_at timestamptz);
CREATE INDEX inventory_l16_live_owners_due_v1 ON inventory_l16_live_owners_v1(last_attempt_at,wallet) WHERE cancelled_at IS NULL;
CREATE TABLE inventory_l16_live_commits_v1 (
 generation text NOT NULL,wallet text NOT NULL,source_stream text NOT NULL,height bigint NOT NULL CHECK(height>0),block_hash text NOT NULL,source_owner text NOT NULL,source_epoch bigint NOT NULL CHECK(source_epoch>0),release_digest text NOT NULL,input_digest text NOT NULL,snapshot_id uuid NOT NULL REFERENCES portfolio_snapshots(id),
 PRIMARY KEY(generation,wallet,source_stream,height),UNIQUE(snapshot_id));
CREATE TRIGGER inventory_l16_live_commit_immutable_v1 BEFORE UPDATE OR DELETE ON inventory_l16_live_commits_v1 FOR EACH ROW EXECUTE FUNCTION inventory_l16_append_only_v2();`

type LiveIdentityAuthority interface {
	auth.RequestIdentityAuthority
	CheckStreamSession(context.Context, auth.StreamPrincipal) error
}

type LiveTransferWorker struct {
	enrollments enrollmentQueue
	retries     walletRetries
	Progress    *consumerhealth.State
	service     *Service
	repository  l17.Repository
	identity    LiveIdentityAuthority
	batch       int
	// freshness bounds the canonical source the worker advances over
	// (CANONICAL_MAX_LAG_BLOCKS, CANONICAL_STALL_SECONDS).
	freshness canonicalsource.Config
}

func NewLiveTransferWorker(service *Service, repository l17.Repository, identity LiveIdentityAuthority, batch int) (*LiveTransferWorker, error) {
	if service == nil || service.authority == nil || service.authority.epochGuard == nil || repository.Pool != service.authority.pool || identity == nil || batch < 1 || batch > 32 {
		return nil, unavailable("worker_config", "", "")
	}
	freshness, e := canonicalsource.ConfigFromEnv(os.Getenv)
	if e != nil {
		return nil, e
	}
	return &LiveTransferWorker{enrollments: enrollmentQueue{wake: make(chan struct{}, 1)}, service: service, repository: repository, identity: identity, batch: batch, freshness: freshness}, nil
}

type enrollmentBusyError struct {
	cause error
}

func (e *enrollmentBusyError) Error() string { return e.cause.Error() }

func (e *enrollmentBusyError) Unwrap() error { return e.cause }

func (w *LiveTransferWorker) EnqueueOwned(ctx context.Context, p auth.IdentityPrincipal) error {
	return w.enqueueOwned(ctx, p, time.Time{})
}

func (w *LiveTransferWorker) enqueueOwned(ctx context.Context, p auth.IdentityPrincipal, requested time.Time) error {
	now := time.Now().UTC()
	if e := p.Validate(now); e != nil {
		return e
	}
	if e := w.identity.CheckStreamSession(ctx, p.StreamPrincipal()); e != nil {
		return e
	}
	a := w.service.authority
	var unchanged bool
	e := a.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM `+a.table("inventory_l16_live_owners_v1")+` WHERE wallet=$1 AND account_id=$2 AND session_id=$3 AND auth_epoch=$4 AND proof_at=$5 AND expires_at=$6 AND cancelled_at IS NULL)`, p.Wallet, p.AccountID, p.SessionID, p.AuthEpoch, p.ProofAt, p.AccessExpiresAt).Scan(&unchanged)
	if e != nil {
		return e
	}
	if unchanged {
		return nil
	}
	tx, e := a.pool.Begin(ctx)
	if e != nil {
		return e
	}
	defer inventoryRollback(tx)
	if e = a.epochGuard(ctx, tx); e != nil {
		return e
	}
	if !requested.IsZero() {
		if e = a.reserveEnrollment(ctx, tx, p.Wallet, requested); e != nil {
			return e
		}
	}
	_, e = tx.Exec(ctx, `INSERT INTO `+a.table("inventory_l16_live_owners_v1")+` (wallet,account_id,session_id,auth_epoch,proof_at,expires_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(wallet) DO UPDATE SET account_id=EXCLUDED.account_id,session_id=EXCLUDED.session_id,auth_epoch=EXCLUDED.auth_epoch,proof_at=EXCLUDED.proof_at,expires_at=EXCLUDED.expires_at,cancelled_at=NULL,updated_at=clock_timestamp()`, p.Wallet, p.AccountID, p.SessionID, p.AuthEpoch, p.ProofAt, p.AccessExpiresAt)
	if e != nil {
		var postgres *pgconn.PgError
		if errors.As(e, &postgres) && postgres.Code == "55P03" {
			return &enrollmentBusyError{cause: e}
		}
		return e
	}
	if e = w.identity.CheckStreamSession(ctx, p.StreamPrincipal()); e != nil {
		return e
	}
	if e = a.epochGuard(ctx, tx); e != nil {
		return e
	}
	return tx.Commit(ctx)
}

func (w *LiveTransferWorker) EnrollmentMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		principal, e := w.identity.AuthenticateRequest(request.Context(), request)
		if e != nil {
			http.Error(response, "owner identity required", http.StatusUnauthorized)
			return
		}
		if request.Method == http.MethodGet || request.Method == http.MethodHead {
			if e = principal.Validate(time.Now()); e == nil {
				e = w.identity.CheckStreamSession(request.Context(), principal.StreamPrincipal())
			}
			if e == nil {
				w.enrollments.schedule(principal)
				next.ServeHTTP(response, request)
				return
			}
		} else if principal.ProofAt.Before(time.Now().Add(-15 * time.Minute)) {
			e = auth.ErrScopeDenied
		} else {
			e = w.EnqueueOwned(request.Context(), principal)
		}
		if e != nil {
			status := http.StatusServiceUnavailable
			if errors.Is(e, auth.ErrScopeDenied) {
				status = http.StatusForbidden
			}
			if status == http.StatusServiceUnavailable {
				slog.ErrorContext(request.Context(), "portfolio enrollment unavailable", slog.Any("err", e), slog.String("method", request.Method))
			}
			http.Error(response, "portfolio enrollment unavailable", status)
			return
		}
		next.ServeHTTP(response, request)
	})
}

func (w *LiveTransferWorker) CancelOwned(ctx context.Context, p auth.IdentityPrincipal) error {
	if e := p.Validate(time.Now()); e != nil {
		return e
	}
	if e := w.identity.CheckStreamSession(ctx, p.StreamPrincipal()); e != nil {
		return e
	}
	a := w.service.authority
	tx, e := a.pool.Begin(ctx)
	if e != nil {
		return e
	}
	defer inventoryRollback(tx)
	if e = a.epochGuard(ctx, tx); e != nil {
		return e
	}
	tag, e := tx.Exec(ctx, `UPDATE `+a.table("inventory_l16_live_owners_v1")+` SET cancelled_at=clock_timestamp() WHERE wallet=$1 AND account_id=$2`, p.Wallet, p.AccountID)
	if e != nil {
		return e
	}
	if tag.RowsAffected() != 1 {
		return auth.ErrScopeDenied
	}
	if e = a.epochGuard(ctx, tx); e != nil {
		return e
	}
	return tx.Commit(ctx)
}

func (w *LiveTransferWorker) RunOnce(ctx context.Context) (int, error) {
	bounded, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	ctx = bounded
	count := 0
	var refused error
	// Bound failed selections independently of successful work. In
	// particular a batch size of one must still reach the next owner.
	for failures := 0; count < w.batch && failures <= w.batch; {
		var owner string
		changed, e := w.processWallet(ctx, "", &owner)
		if e != nil {
			if owner == "" || ctx.Err() != nil {
				return count, e
			}
			refused = e
			failures++
			continue
		}
		if !changed {
			break
		}
		count++
	}
	if count > 0 {
		// A later refusal in this batch cannot erase committed progress.
		if refused != nil {
			w.Progress.Record(nil, "")
		}
		return count, nil
	}
	return count, refused
}

func (w *LiveTransferWorker) processNext(ctx context.Context) (bool, error) {
	return w.processWallet(ctx, "")
}

func (w *LiveTransferWorker) processWallet(ctx context.Context, selectedWallet string, attempted ...*string) (changed bool, result error) {
	var retryWallet string
	var idle bool
	var expires time.Time
	defer func() {
		if ctx.Err() != nil && errors.Is(result, context.Canceled) {
			return
		}
		if idle && result == nil {
			w.Progress.Idle()
			return
		}
		if result == nil && !changed {
			return
		}
		if retryWallet != "" && selectedWallet == "" && ctx.Err() == nil {
			if len(attempted) > 0 {
				*attempted[0] = retryWallet
			}
			if delay := w.retries.finish(retryWallet, time.Now(), expires, result); delay > 0 {
				r := diagnostic(result, "wallet_commit", "", "")
				slog.WarnContext(ctx, "live portfolio wallet deferred", "retry_in", delay, "error_class", consumerhealth.ErrorClass(result), "reason", r.reason, "token", r.token, "tx", r.transaction)
			}
		}
		observed := result
		class := consumerhealth.ErrorClass(result)
		if errors.Is(observed, ErrBaselineUnavailable) || errors.Is(observed, consumerhealth.ErrSourceNotCurrent) {
			class = consumerhealth.SourceUnavailableClass
		}
		w.Progress.Record(observed, class, retryWallet)
	}()
	bounded, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	a := w.service.authority
	tx, e := a.pool.BeginTx(bounded, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if e != nil {
		return false, e
	}
	defer inventoryRollback(tx)
	if e = a.epochGuard(bounded, tx); e != nil {
		return false, e
	}
	if _, e = tx.Exec(bounded, `SET LOCAL search_path TO `+a.schema+`,pg_catalog`); e != nil {
		return false, e
	}
	fresh, e := w.readSourceTx(bounded, tx)
	if e != nil {
		return false, e
	}
	var p auth.IdentityPrincipal
	var priorHeight int64
	var priorHash *string
	var priorSnapshot, priorSource *string
	e = tx.QueryRow(bounded, `SELECT wallet,account_id,session_id,auth_epoch,proof_at,expires_at,accepted_height,accepted_hash,accepted_snapshot::text,source_digest FROM inventory_l16_live_owners_v1 WHERE cancelled_at IS NULL AND expires_at>clock_timestamp() AND ($1='' AND last_attempt_at<clock_timestamp()-interval '1 second' AND NOT(wallet=ANY($2::text[])) OR $1=wallet) ORDER BY last_attempt_at,wallet LIMIT 1 FOR UPDATE SKIP LOCKED`, selectedWallet, w.retries.waiting(time.Now())).Scan(&p.Wallet, &p.AccountID, &p.SessionID, &p.AuthEpoch, &p.ProofAt, &p.AccessExpiresAt, &priorHeight, &priorHash, &priorSnapshot, &priorSource)
	if errors.Is(e, pgx.ErrNoRows) {
		if selectedWallet == "" {
			enrolled, enrolledErr := w.liveEnrolledTx(bounded, tx)
			if enrolledErr != nil {
				return false, enrolledErr
			}
			idle = !enrolled
		}
		return false, nil
	}
	if e != nil {
		return false, e
	}
	if fresh.State != canonicalsource.StateCurrent {
		// The background pass stops without advancing and the health state
		// says why; a requested replay refuses rather than serve old data.
		if selectedWallet == "" {
			return false, nil
		}
		return false, consumerhealth.SourceError(fresh)
	}
	if selectedWallet == "" {
		var stop context.CancelFunc
		bounded, stop = context.WithTimeout(bounded, 12*time.Second)
		defer stop()
	}
	retryWallet = p.Wallet
	expires = p.AccessExpiresAt
	if e = p.Validate(time.Now()); e != nil {
		return false, diagnostic(e, "principal", "", "")
	}
	if e = w.identity.CheckStreamSession(bounded, p.StreamPrincipal()); e != nil {
		return false, diagnostic(e, "session", "", "")
	}
	if _, e = tx.Exec(bounded, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, "portfolio:"+a.generation+":"+p.Wallet); e != nil {
		return false, diagnostic(e, "wallet_lock", "", "")
	}
	head, headHash, e := w.acceptedHeadTx(bounded, tx)
	if e != nil {
		return false, diagnostic(e, "accepted_head", "", "")
	}
	seeds, e := w.acceptedSnapshotsTx(bounded, tx, p.Wallet, priorHeight, priorHash, priorSnapshot, priorSource)
	if e != nil {
		return false, diagnostic(e, "accepted_snapshots", "", "")
	}
	if priorHeight > 0 {
		var canonical string
		if selectedWallet == "" {
			canonical, e = a.indexedHash(bounded, tx, priorHeight)
		} else {
			_, canonical, e = a.liveHeaderByNumber(bounded, priorHeight)
		}
		if e != nil {
			return false, diagnostic(e, "prior_header", "", "")
		}
		if priorHash == nil || canonical != *priorHash {
			_, err := w.quarantineLiveWalletTx(bounded, tx, p.Wallet, priorHeight, canonical)
			return false, diagnostic(err, "prior_hash", "", "")
		}
	}
	if head < priorHeight || head == priorHeight && (priorHash == nil || *priorHash != headHash) {
		return false, diagnostic(delivery.ErrIntegrity, "head_regression", "", "")
	}
	var quarantined bool
	if e = tx.QueryRow(bounded, `SELECT EXISTS(SELECT 1 FROM inventory_l16_quarantine_v2 WHERE generation=$1 AND left(partition,length($2))=$2 AND height<=$3)`, a.generation, "125:"+p.Wallet+":", head).Scan(&quarantined); e != nil {
		return false, diagnostic(e, "quarantine_read", "", "")
	}
	if quarantined {
		return false, diagnostic(ErrParity, "quarantine_active", "", "")
	}
	active := head != priorHeight
	if selectedWallet == "" && priorHeight > 0 && head > priorHeight && head-priorHeight < 600 {
		active, e = walletActivity(bounded, tx, p.Wallet, seeds, priorHeight, head)
		if e != nil {
			return false, diagnostic(e, "wallet_activity", "", "")
		}
	}
	if !active {
		if _, e = tx.Exec(bounded, `UPDATE inventory_l16_live_owners_v1 SET last_attempt_at=clock_timestamp() WHERE wallet=$1`, p.Wallet); e != nil {
			return false, diagnostic(e, "attempt_write", "", "")
		}
		return true, tx.Commit(bounded)
	}
	owner, epoch, e := a.observeSourceLease(bounded, tx)
	if e != nil {
		return false, diagnostic(e, "source_lease", "", "")
	}
	if _, e = tx.Exec(bounded, `SAVEPOINT live_wallet_fold`); e != nil {
		return false, diagnostic(e, "savepoint", "", "")
	}
	snapshots := []RebuildSnapshot{}
	histories := map[string]liveReplayHistory{}
	after := ""
	for {
		rows, e := tx.Query(bounded, `SELECT token FROM (SELECT DISTINCT t.token FROM indexer.indexer_token_transfers_v1 t JOIN indexer.indexer_canonical_creations_v1 c ON c.token=t.token WHERE t.chain_id=125 AND t.height>$4 AND t.height<=$1 AND (t.from_address=$2 OR t.to_address=$2) UNION SELECT unnest($5::text[])) tokens WHERE token>$3 ORDER BY token LIMIT 10000`, head, p.Wallet, after, priorHeight, liveSeedTokens(seeds))
		if e != nil {
			return false, diagnostic(e, "token_lookup", "", "")
		}
		tokens := []string{}
		for rows.Next() {
			var token string
			if e = rows.Scan(&token); e != nil {
				rows.Close()
				return false, diagnostic(e, "token_scan", "", "")
			}
			tokens = append(tokens, token)
		}
		e = rows.Err()
		rows.Close()
		if e != nil {
			return false, diagnostic(e, "token_lookup", "", "")
		}
		for _, token := range tokens {
			var seed *RebuildSnapshot
			if prior, ok := seeds[token]; ok && prior.Algorithm == Algorithm && prior.ReleaseDigest == w.service.release {
				seed = &prior
			}
			var history liveReplayHistory
			indexedHead := ""
			if selectedWallet == "" || seed != nil && seed.WalletMovements {
				indexedHead = headHash
			}
			snapshot, e := w.service.liveContinueObservedTx(bounded, tx, p.Wallet, token, head, seed, indexedHead, &history)
			// A failed replay otherwise rolls back last_attempt_at and
			// wins every subsequent batch ahead of unprocessed owners.
			if selectedWallet == "" && errors.Is(e, ErrBaselineUnavailable) {
				if _, err := tx.Exec(bounded, `ROLLBACK TO SAVEPOINT live_wallet_fold`); err != nil {
					return false, diagnostic(err, "rollback", token, "")
				}
				if _, err := tx.Exec(bounded, `UPDATE inventory_l16_live_owners_v1 SET last_attempt_at=clock_timestamp() WHERE wallet=$1`, p.Wallet); err != nil {
					return false, diagnostic(err, "attempt_write", token, "")
				}
				if err := a.epochGuard(bounded, tx); err != nil {
					return false, diagnostic(err, "epoch_guard", token, "")
				}
				if err := tx.Commit(bounded); err != nil {
					return false, diagnostic(err, "wallet_commit", token, "")
				}
				return false, diagnostic(e, "replay", token, "")
			}
			if errors.Is(e, errLiveEnrollmentPending) {
				// A durable page is progress for the advisory.
				if _, e = tx.Exec(bounded, `UPDATE inventory_l16_live_owners_v1 SET last_attempt_at=clock_timestamp() WHERE wallet=$1`, p.Wallet); e != nil {
					return false, diagnostic(e, "page_write", token, "")
				}
				if e = w.identity.CheckStreamSession(bounded, p.StreamPrincipal()); e != nil {
					return false, diagnostic(e, "session", token, "")
				}
				if e = a.epochGuard(bounded, tx); e != nil {
					return false, diagnostic(e, "epoch_guard", token, "")
				}
				if snapshot.SourceOwner != owner || snapshot.SourceEpoch != epoch {
					return false, diagnostic(delivery.ErrLease, "source_epoch", token, "")
				}
				if e = a.fenceSourceLease(bounded, tx, owner, epoch); e != nil {
					return false, diagnostic(e, "source_lease", token, "")
				}
				return true, tx.Commit(bounded)
			}
			if errors.Is(e, ErrParity) {
				parityErr := e
				if _, e = tx.Exec(bounded, `ROLLBACK TO SAVEPOINT live_wallet_fold`); e != nil {
					return false, diagnostic(e, "rollback", token, "")
				}
				raw, e := json.Marshal(snapshot)
				if e != nil {
					return false, diagnostic(e, "quarantine_encoding", token, "")
				}
				if _, e = tx.Exec(bounded, `INSERT INTO inventory_l16_quarantine_v2(generation,partition,height,block_hash,reason,payload) VALUES($1,$2,$3,$4,'dual_node_or_inventory_parity',$5) ON CONFLICT DO NOTHING`, a.generation, snapshot.Partition, head, snapshot.BlockHash, raw); e != nil {
					return false, diagnostic(e, "quarantine_write", token, "")
				}
				if _, e = tx.Exec(bounded, `UPDATE inventory_l16_live_owners_v1 SET last_attempt_at=clock_timestamp() WHERE wallet=$1`, p.Wallet); e != nil {
					return false, diagnostic(e, "attempt_write", token, "")
				}
				if e = a.epochGuard(bounded, tx); e != nil {
					return false, diagnostic(e, "epoch_guard", token, "")
				}
				if e = a.fenceSourceLease(bounded, tx, owner, epoch); e != nil {
					return false, diagnostic(e, "source_lease", token, "")
				}
				if e = tx.Commit(bounded); e != nil {
					return false, diagnostic(e, "wallet_commit", token, "")
				}
				return false, diagnostic(parityErr, "balance_parity", token, "")
			}
			if e != nil {
				return false, diagnostic(e, "replay", token, "")
			}
			if snapshot.BlockHash != headHash || snapshot.SourceOwner != owner || snapshot.SourceEpoch != epoch {
				return false, diagnostic(delivery.ErrIntegrity, "snapshot_binding", token, "")
			}
			snapshots = append(snapshots, snapshot)
			histories[snapshot.Partition] = history
			if len(snapshots) > 100000 {
				return false, unavailable("wallet_token_limit", token, "")
			}
			after = token
		}
		if len(tokens) < 10000 {
			break
		}
	}
	for _, snapshot := range snapshots {
		if e = w.service.livePersistReplayTx(bounded, tx, snapshot, nil); e != nil {
			return false, diagnostic(e, "replay_write", partitionToken(snapshot.Partition), "")
		}
	}
	summary, source, e := w.commitWalletTx(bounded, tx, p.Wallet, head, headHash, snapshots, histories)
	if e != nil {
		return false, diagnostic(e, "wallet_summary", "", "")
	}
	if e = w.identity.CheckStreamSession(bounded, p.StreamPrincipal()); e != nil {
		return false, diagnostic(e, "session", "", "")
	}
	if e = p.Validate(time.Now()); e != nil {
		return false, diagnostic(e, "principal", "", "")
	}
	var accepted bool
	if e = tx.QueryRow(bounded, acceptedHeadBindingSQL, a.sourceStream, head, head, w.freshness.MaxLagBlocks, headHash).Scan(&accepted); e != nil {
		return false, diagnostic(e, "final_head", "", "")
	}
	if !accepted {
		return false, diagnostic(delivery.ErrIntegrity, "final_head", "", "")
	}
	if _, e = tx.Exec(bounded, `INSERT INTO inventory_l16_live_commits_v1 (generation,wallet,source_stream,height,block_hash,source_owner,source_epoch,release_digest,input_digest,snapshot_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, a.generation, p.Wallet, a.sourceStream, head, headHash, owner, epoch, w.service.release, source, summary.SnapshotID); e != nil {
		return false, diagnostic(e, "commit_write", "", "")
	}
	tag, e := tx.Exec(bounded, `UPDATE inventory_l16_live_owners_v1 SET accepted_height=$2,accepted_hash=$3,accepted_snapshot=$4,source_digest=$5,last_attempt_at=clock_timestamp() WHERE wallet=$1 AND account_id=$6 AND session_id=$7 AND cancelled_at IS NULL AND expires_at>clock_timestamp()`, p.Wallet, head, headHash, summary.SnapshotID, source, p.AccountID, p.SessionID)
	if e != nil {
		return false, diagnostic(e, "owner_update", "", "")
	}
	if tag.RowsAffected() != 1 {
		return false, diagnostic(auth.ErrScopeDenied, "owner_scope", "", "")
	}
	if e = a.epochGuard(bounded, tx); e != nil {
		return false, diagnostic(e, "epoch_guard", "", "")
	}
	if e = a.fenceSourceLease(bounded, tx, owner, epoch); e != nil {
		return false, diagnostic(e, "source_lease", "", "")
	}
	return true, tx.Commit(bounded)
}

// readSourceTx reads the canonical source of the worker's stream and keeps
// the reading on the consumer health state.
func (w *LiveTransferWorker) readSourceTx(ctx context.Context, tx pgx.Tx) (canonicalsource.Freshness, error) {
	source, e := canonicalsource.Read(ctx, tx, w.service.authority.sourceStream, w.freshness)
	if e != nil {
		return source, e
	}
	w.Progress.RecordSource(source)
	return source, nil
}

// liveEnrolledTx reports whether any wallet holds a live enrolment.
func (w *LiveTransferWorker) liveEnrolledTx(ctx context.Context, tx pgx.Tx) (bool, error) {
	var enrolled bool
	e := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM inventory_l16_live_owners_v1 WHERE cancelled_at IS NULL AND expires_at>clock_timestamp())`).Scan(&enrolled)
	return enrolled, e
}

// acceptedHeadBindingSQL is the hash binding of an accepted head (stream $1,
// height $2 and $3, lag bound $4) to the committed chain, checked again with
// the head's hash ($5) before the wallet commits. The typed height is
// accepted at or below the newest committed head, which must be healthy.
// The completeness row at the typed height is bound to that head's chain by
// an anchor: the newest head this stream observed at or below the typed
// height, no more than the lag bound below it, must be healthy and carry
// the same hash as this stream's completeness row at the anchor height. The
// indexer completes blocks only when each extends its parent, so the typed
// block descends from the anchor block. No committed head row at the typed
// height may name another hash or be quarantined. When the anchor is the
// typed height itself this is the head row at exactly that height.
const acceptedHeadBindingSQL = `SELECT EXISTS(SELECT 1 FROM indexer.indexer_block_completeness_v1 c WHERE c.chain_id=125 AND c.stream_id=$1 AND c.height=$2::bigint AND c.block_hash=$5 AND c.fetch_complete AND c.required_decode_complete AND c.raw_count=(SELECT count(*) FROM indexer.indexer_raw_logs_v1 r WHERE r.chain_id=c.chain_id AND r.height=c.height) AND (SELECT v.integrity FROM indexer.indexer_committed_heads_v2 v WHERE v.chain_id=125 AND v.height>=$3::numeric ORDER BY v.height DESC LIMIT 1)='healthy' AND NOT EXISTS(SELECT 1 FROM indexer.indexer_committed_heads_v1 x WHERE x.chain_id=125 AND x.height=$3::numeric AND (x.block_hash<>c.block_hash OR x.integrity<>'healthy')) AND EXISTS(SELECT 1 FROM indexer.indexer_committed_heads_v1 a JOIN indexer.indexer_block_completeness_v1 b ON b.chain_id=a.chain_id AND b.stream_id=a.stream_id AND b.height=a.height::bigint AND b.block_hash=a.block_hash AND b.fetch_complete AND b.required_decode_complete WHERE a.chain_id=125 AND a.stream_id=$1 AND a.integrity='healthy' AND a.height=(SELECT s.height FROM indexer.indexer_committed_heads_v2 s WHERE s.chain_id=125 AND s.height<=$3::numeric AND s.height>=$3::numeric-$4::bigint AND EXISTS(SELECT 1 FROM indexer.indexer_committed_heads_v1 o WHERE o.chain_id=125 AND o.stream_id=$1 AND o.height=s.height OFFSET 0) ORDER BY s.height DESC LIMIT 1)))`

// acceptedHeadTx returns the typed height and hash a wallet pass accepts, under
// the binding of acceptedHeadBindingSQL.
func (w *LiveTransferWorker) acceptedHeadTx(ctx context.Context, tx pgx.Tx) (int64, string, error) {
	var height int64
	var blockHash string
	if w.freshness.MaxLagBlocks <= 0 {
		return 0, "", unavailable("head_lag_config", "", "")
	}
	e := tx.QueryRow(ctx, `SELECT LEAST(raw_complete_height,typed_complete_height) FROM indexer.indexer_ingest_watermarks_v1 WHERE chain_id=125 AND stream_id=$1`, w.service.authority.sourceStream).Scan(&height)
	if e != nil {
		return 0, "", e
	}
	e = tx.QueryRow(ctx, `SELECT c.height,c.block_hash FROM indexer.indexer_block_completeness_v1 c WHERE c.chain_id=125 AND c.stream_id=$1 AND c.height=$2::bigint AND c.fetch_complete AND c.required_decode_complete AND c.raw_count=(SELECT count(*) FROM indexer.indexer_raw_logs_v1 r WHERE r.chain_id=c.chain_id AND r.height=c.height) AND (SELECT v.integrity FROM indexer.indexer_committed_heads_v2 v WHERE v.chain_id=125 AND v.height>=$3::numeric ORDER BY v.height DESC LIMIT 1)='healthy' AND NOT EXISTS(SELECT 1 FROM indexer.indexer_committed_heads_v1 x WHERE x.chain_id=125 AND x.height=$3::numeric AND (x.block_hash<>c.block_hash OR x.integrity<>'healthy')) AND EXISTS(SELECT 1 FROM indexer.indexer_committed_heads_v1 a JOIN indexer.indexer_block_completeness_v1 b ON b.chain_id=a.chain_id AND b.stream_id=a.stream_id AND b.height=a.height::bigint AND b.block_hash=a.block_hash AND b.fetch_complete AND b.required_decode_complete WHERE a.chain_id=125 AND a.stream_id=$1 AND a.integrity='healthy' AND a.height=(SELECT s.height FROM indexer.indexer_committed_heads_v2 s WHERE s.chain_id=125 AND s.height<=$3::numeric AND s.height>=$3::numeric-$4::bigint AND EXISTS(SELECT 1 FROM indexer.indexer_committed_heads_v1 o WHERE o.chain_id=125 AND o.stream_id=$1 AND o.height=s.height OFFSET 0) ORDER BY s.height DESC LIMIT 1))`, w.service.authority.sourceStream, height, height, w.freshness.MaxLagBlocks).Scan(&height, &blockHash)
	if e != nil {
		return 0, "", e
	}
	if height <= 0 || !hash.MatchString(blockHash) {
		return 0, "", delivery.ErrIntegrity
	}
	return height, blockHash, nil
}

func (w *LiveTransferWorker) commitWalletTx(ctx context.Context, tx pgx.Tx, wallet string, head int64, headHash string, snapshots []RebuildSnapshot, histories map[string]liveReplayHistory) (l17.Summary, string, error) {
	var summary l17.Summary
	raw, e := json.Marshal(struct {
		Generation, Release, Wallet, Hash string
		Height                            int64
		Snapshots                         []RebuildSnapshot
	}{w.service.authority.generation, w.service.release, wallet, headHash, head, snapshots})
	if e != nil {
		return summary, "", e
	}
	source := delivery.Hash(raw)
	a := w.service.authority
	if _, e = tx.Exec(ctx, `INSERT INTO `+a.table("inventory_l16_snapshots_v2")+` (generation,partition,snapshot_digest,payload,height,block_hash,release_digest) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`, a.generation, "live-wallet:"+wallet, source, raw, head, headHash, w.service.release); e != nil {
		return summary, "", e
	}
	var revisionRaw string
	if e = tx.QueryRow(ctx, `SELECT COALESCE(max(revision),0)::text FROM portfolio_snapshots WHERE wallet=$1`, wallet).Scan(&revisionRaw); e != nil {
		return summary, "", e
	}
	revision, e := Uint256(revisionRaw)
	if e != nil {
		return summary, "", e
	}
	revision.Add(revision, big.NewInt(1))
	if revision.BitLen() > 256 {
		return summary, "", delivery.ErrIntegrity
	}
	header, e := w.service.authority.rpc.HeaderByHash(ctx, common.HexToHash(headHash))
	if e != nil {
		return summary, "", e
	}
	if header == nil || header.Number == nil || header.Number.Int64() != head || header.Time > 1<<63-1 {
		return summary, "", delivery.ErrIntegrity
	}
	at := time.Unix(int64(header.Time), 0).UTC()
	watermark := l17.Watermark{ChainID: "125", Height: strconv.FormatInt(head, 10), BlockHash: headHash, ProjectionRevision: revision.String(), ObservedAt: at.Format("2006-01-02T15:04:05.000Z"), Integrity: statusHealthy}
	positions := make([]l17.Position, 0, len(snapshots))
	for _, snapshot := range snapshots {
		parts := strings.Split(snapshot.Partition, ":")
		if len(parts) != 3 || parts[1] != wallet || snapshot.Height != head || snapshot.BlockHash != headHash || !snapshot.ObservedThrough.Equal(at) {
			return summary, "", delivery.ErrIntegrity
		}
		mark, e := indexedMarkPriceTx(ctx, tx, parts[2], head)
		if e != nil {
			return summary, "", diagnostic(e, "mark_price", parts[2], "")
		}
		quality := statusUnpriced
		if mark != nil {
			quality = "priced"
		}
		position, e := ProjectPosition(wallet, parts[2], snapshot.State, watermark, mark, quality)
		if e != nil {
			return summary, "", e
		}
		if snapshot.CompleteFromHeight > 0 {
			position.CompleteFromHeight = strconv.FormatInt(snapshot.CompleteFromHeight, 10)
			position.RealizedBasisQuality = statusPartial
			position.RealizedPnlRaw = nil
		}
		positions = append(positions, position)
	}
	id := uuid.NewSHA1(uuid.NameSpaceOID, []byte("live-transfers:"+source)).String()
	summary, e = l17.Aggregate(wallet, id, watermark, positions)
	if e != nil {
		return summary, "", e
	}
	notice := l17.Notice{Wallet: wallet, SnapshotID: id, Revision: revision.String(), Algorithm: Algorithm}
	payload, e := json.Marshal(notice)
	if e != nil {
		return summary, "", e
	}
	envelope := delivery.Envelope{EventID: source, EventType: portfolioSnapshotV2, SchemaVersion: 1, ChainID: 125, SourceOrder: delivery.SourceOrder{Height: strconv.FormatInt(head, 10), TransactionIndex: "0", LogIndex: "0"}, EmittedAt: at, TraceID: source, PayloadHash: delivery.Hash(payload), Payload: payload}
	summary, e = w.repository.CommitFullProjectionDeliveryTx(ctx, tx, w.service.outbox, portfolioSnapshotV2, source, summary, positions, time.Now().UTC().Add(24*time.Hour), envelope)
	if e != nil {
		return summary, "", e
	}
	if len(snapshots) > 0 {
		if e = w.service.commitRebuiltHistoryTx(ctx, tx, wallet, id, source, snapshots, w.repository, histories); e != nil {
			return summary, "", e
		}
	} else {
		if e = w.repository.CommitHistoryTx(ctx, tx, wallet, id, source, []l17.HistoryRecord{}); e != nil {
			return summary, "", e
		}
	}
	return summary, source, nil
}

func (s *Service) liveArchiveRecordsTx(ctx context.Context, tx pgx.Tx, snapshot RebuildSnapshot, records []EconomicRecord) error {
	a := s.authority
	for _, record := range records {
		identity, err := record.Leg.Identity.Key()
		if err != nil {
			return err
		}
		raw, err := json.Marshal(record)
		if err != nil {
			return err
		}
		digest := delivery.Hash(raw)
		if _, err = tx.Exec(ctx, `INSERT INTO `+a.table("inventory_l16_archive_v2")+` (generation,partition,identity,payload_hash,payload) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, a.generation, snapshot.Partition, identity, digest, raw); err != nil {
			return err
		}
		var old string
		if err = tx.QueryRow(ctx, `SELECT payload_hash FROM `+a.table("inventory_l16_archive_v2")+` WHERE generation=$1 AND partition=$2 AND identity=$3`, a.generation, snapshot.Partition, identity).Scan(&old); err != nil {
			return err
		}
		if old != digest {
			return delivery.ErrIntegrity
		}
	}
	return nil
}

func (s *Service) livePersistReplayTx(ctx context.Context, tx pgx.Tx, snapshot RebuildSnapshot, records []EconomicRecord) error {
	a := s.authority
	if err := s.liveArchiveRecordsTx(ctx, tx, snapshot, records); err != nil {
		return err
	}
	raw, err := json.Marshal(snapshot)
	if err != nil {
		return err
	}
	digest := delivery.Hash(raw)
	if _, err = tx.Exec(ctx, `INSERT INTO `+a.table("inventory_l16_snapshots_v2")+` (generation,partition,snapshot_digest,payload,height,block_hash,release_digest) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`, a.generation, snapshot.Partition, digest, raw, snapshot.Height, snapshot.BlockHash, snapshot.ReleaseDigest); err != nil {
		return err
	}
	for _, cp := range snapshot.Checkpoints {
		payload, e := json.Marshal(struct {
			Checkpoint    Checkpoint `json:"checkpoint"`
			ReleaseDigest string     `json:"releaseDigest"`
			InputDigest   string     `json:"inputDigest"`
		}{cp, snapshot.ReleaseDigest, snapshot.InputDigest})
		if e != nil {
			return e
		}
		if _, e = tx.Exec(ctx, `INSERT INTO `+a.table("inventory_l16_checkpoints_v2")+` (generation,partition,day,snapshot_digest,checkpoint_digest,payload) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, a.generation, snapshot.Partition, cp.Day, digest, delivery.Hash(payload), payload); e != nil {
			return e
		}
	}
	var currentHeight int64
	var currentGeneration, currentDigest string
	err = tx.QueryRow(ctx, `SELECT height,generation,snapshot_digest FROM `+a.table("inventory_l16_active_v2")+` WHERE partition=$1 FOR UPDATE`, snapshot.Partition).Scan(&currentHeight, &currentGeneration, &currentDigest)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if err == nil && currentHeight > snapshot.Height {
		return delivery.ErrIntegrity
	}
	if err == nil && currentHeight == snapshot.Height && currentDigest != digest {
		var priorRaw []byte
		if e := tx.QueryRow(ctx, `SELECT payload FROM `+a.table("inventory_l16_snapshots_v2")+` WHERE generation=$1 AND partition=$2 AND snapshot_digest=$3`, currentGeneration, snapshot.Partition, currentDigest).Scan(&priorRaw); e != nil {
			return e
		}
		var prior RebuildSnapshot
		if delivery.Hash(priorRaw) != currentDigest {
			return delivery.ErrIntegrity
		}
		if e := json.Unmarshal(priorRaw, &prior); e != nil {
			return e
		}
		if currentGeneration != a.generation || !sameReplaySnapshot(prior, snapshot) {
			return delivery.ErrIntegrity
		}
	}
	now := time.Now().UTC()
	envelope := delivery.Envelope{EventID: digest, EventType: RebuildSubject, SchemaVersion: 1, ChainID: 125, SourceOrder: delivery.SourceOrder{Height: strconv.FormatInt(snapshot.Height, 10), TransactionIndex: "0", LogIndex: "0"}, EmittedAt: now, TraceID: digest, PayloadHash: digest, Payload: raw}
	if err == nil && currentDigest == digest {
		return nil
	}
	if err = s.outbox.Enqueue(ctx, tx, RebuildSubject, envelope); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO `+a.table("inventory_l16_active_v2")+` (partition,generation,snapshot_digest,height) VALUES ($1,$2,$3,$4) ON CONFLICT (partition) DO UPDATE SET generation=EXCLUDED.generation,snapshot_digest=EXCLUDED.snapshot_digest,height=EXCLUDED.height`, snapshot.Partition, a.generation, digest, snapshot.Height)
	return err
}

func (w *LiveTransferWorker) RebuildOwned(ctx context.Context, p auth.IdentityPrincipal) (l17.Summary, error) {
	if e := w.EnqueueOwned(ctx, p); e != nil {
		return l17.Summary{}, e
	}
	if _, e := w.processWallet(ctx, p.Wallet); e != nil {
		return l17.Summary{}, e
	}
	var raw []byte
	e := w.service.authority.pool.QueryRow(ctx, `SELECT s.summary FROM `+w.service.authority.table("inventory_l16_live_owners_v1")+` o JOIN `+w.service.authority.table("portfolio_snapshots")+` s ON s.id=o.accepted_snapshot WHERE o.wallet=$1 AND o.account_id=$2 AND o.cancelled_at IS NULL AND o.expires_at>clock_timestamp()`, p.Wallet, p.AccountID).Scan(&raw)
	if e != nil {
		return l17.Summary{}, e
	}
	var summary l17.Summary
	if e = json.Unmarshal(raw, &summary); e != nil {
		return summary, e
	}
	if e = w.identity.CheckStreamSession(ctx, p.StreamPrincipal()); e != nil {
		return l17.Summary{}, e
	}
	return summary, nil
}
