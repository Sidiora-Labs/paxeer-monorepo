package l18

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strconv"
	"strings"
	"time"

	iface "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type Actor struct {
	Wallet string
	Roles  map[string]bool
}
type JourneyService struct {
	ledger                         *Ledger
	creator                        *Creator
	key                            []byte
	now                            func() time.Time
	releaseDigest, interfaceDigest string
	sourceStream                   string
}
type CreatorClaim struct {
	TransactionHash string `json:"transactionHash"`
	AmountRaw       string `json:"amountRaw"`
}

type CreatorMarket struct {
	Pool  string `json:"pool"`
	Token string `json:"token"`
}

type RewardPage struct {
	CreatorMarkets map[string]CreatorMarket
	RecentClaims   map[string][]CreatorClaim
	Summary        *PayoutSummary
	Items          []iface.Reward
	NextCursor     *string
	Block          Checkpoint
}
type marketSource struct {
	NFTID, Pool, Creator, Token          string
	Height                               uint64
	BlockHash, TxHash, TxIndex, LogIndex string
}

// cashbackProgram names the rewards that the referral campaigns' cashback
// accrual books in the reward ledger.
const cashbackProgram = "cashback"

type rewardCursor struct {
	Wallet      string     `json:"wallet"`
	Program     string     `json:"program"`
	After       string     `json:"after"`
	Block       Checkpoint `json:"block"`
	Expires     int64      `json:"expires"`
	Resource    string     `json:"resource"`
	SchemaMajor int        `json:"schemaMajor"`
	Interface   string     `json:"interface"`
}

type PreparedRewardData struct {
	iface.RewardClaimData
	ExpiresAt string `json:"expiresAt"`
}
type PreparedReward struct {
	Data        PreparedRewardData `json:"data"`
	GeneratedAt string             `json:"generatedAt"`
	NextCursor  *string            `json:"nextCursor"`
	Quality     string             `json:"quality"`
	RequestID   string             `json:"requestId"`
	Revision    *string            `json:"revision"`
	Watermark   *iface.Watermark   `json:"watermark"`
}

func NewCommittedCreator(ctx context.Context, r RPC, now func() time.Time, committed func(context.Context) (Checkpoint, error), digest string, runtimeHashes map[string]string) (*Creator, error) {
	if r == nil || now == nil || committed == nil || digest != ManifestDigest {
		return nil, ErrUnavailable
	}
	frozen := map[string]string{}
	for address, digest := range runtimeHashes {
		frozen[address] = digest
	}
	var sourceErr error
	c := &Creator{rpc: r, now: now, committed: func(ctx context.Context) (Checkpoint, error) {
		b, e := committed(ctx)
		sourceErr = e
		return b, e
	}}
	c.attest = func(ctx context.Context, b Checkpoint) error { return verifyRuntime(ctx, r, b, frozen) }
	_, e := c.checkpoint(ctx)
	c.committed = committed
	if e == nil {
		return c, nil
	}
	if !sourceNotCurrent(sourceErr) {
		return nil, e
	}
	// The canonical source was read and is behind or unavailable. The creator
	// is constructed without a checkpoint: every read that needs one asks the
	// source again and answers unavailable until it is current. The deployed
	// runtime is still verified now, at the node's latest block, so a wrong
	// document stays fatal.
	latest, e := (&Creator{rpc: r, now: now}).checkpoint(ctx)
	if e != nil {
		return nil, e
	}
	if e = c.attest(ctx, latest); e != nil {
		return nil, e
	}
	return c, nil
}
func verifyRuntime(ctx context.Context, r RPC, b Checkpoint, runtimeHashes map[string]string) error {
	var e error
	targets := []string{NFT, Accumulator, FeesRouter, USDL}
	batcher, batching := r.(batchRPC)
	if !batching && ctx.Value(rewardProgressKey{}) != nil {
		batcher, batching = rewardRuntimeRPC{r}, true
	}
	codes := make([]hexutil.Bytes, len(targets))
	slots := make([]hexutil.Bytes, len(targets))
	primary := make([]rpc.BatchElem, 0, len(targets)*2)
	bound := map[string]any{fieldBlockHash: b.Hash, fieldRequireCanonical: true}
	if batching {
		for i, target := range targets {
			primary = append(primary,
				rpc.BatchElem{Method: "eth_getCode", Args: []any{target, bound}, Result: &codes[i]},
				rpc.BatchElem{Method: "eth_getStorageAt", Args: []any{target, "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc", bound}, Result: &slots[i]})
		}
	}
	implementationCodes := make([]hexutil.Bytes, len(targets))
	implementationResults := make(map[int]int)
	var implementations []rpc.BatchElem
	implementationsRead := false
	for i, target := range targets {
		expected := runtimeHashes[target]
		if !hash.MatchString(expected) {
			return ErrUnavailable
		}
		var code hexutil.Bytes
		if batching {
			if i == 0 {
				if e = nodeBatch(ctx, batcher, primary); e != nil {
					return e
				}
			}
			code, e = codes[i], primary[2*i].Error
		} else {
			e = nodeCall(ctx, r, &code, "eth_getCode", target, bound)
		}
		if e != nil {
			return e
		}
		if len(code) == 0 || strings.ToLower(crypto.Keccak256Hash(code).Hex()) != expected {
			return ErrUnavailable
		}
		var slot hexutil.Bytes
		if batching {
			slot, e = slots[i], primary[2*i+1].Error
		} else {
			e = nodeCall(ctx, r, &slot, "eth_getStorageAt", target, "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc", bound)
		}
		if e != nil {
			return e
		}
		if len(slot) != 32 {
			return ErrUnavailable
		}
		implementation := common.BytesToAddress(slot[12:])
		if implementation != (common.Address{}) {
			expectedImplementation := runtimeHashes[strings.ToLower(implementation.Hex())]
			if !hash.MatchString(expectedImplementation) {
				return ErrUnavailable
			}
			var implementationCode hexutil.Bytes
			if batching {
				if !implementationsRead {
					for j, candidate := range slots {
						if len(candidate) != 32 || primary[2*j+1].Error != nil {
							continue
						}
						address := common.BytesToAddress(candidate[12:])
						if address != (common.Address{}) {
							implementationResults[j] = len(implementations)
							implementations = append(implementations, rpc.BatchElem{Method: "eth_getCode", Args: []any{address.Hex(), bound}, Result: &implementationCodes[j]})
						}
					}
					if e = nodeBatch(ctx, batcher, implementations); e != nil {
						return e
					}
					implementationsRead = true
				}
				implementationCode, e = implementationCodes[i], implementations[implementationResults[i]].Error
			} else {
				e = nodeCall(ctx, r, &implementationCode, "eth_getCode", implementation.Hex(), bound)
			}
			if e != nil {
				return e
			}
			if len(implementationCode) == 0 || strings.ToLower(crypto.Keccak256Hash(implementationCode).Hex()) != expectedImplementation {
				return ErrUnavailable
			}
		}
	}
	return nil
}
func NewJourneyService(l *Ledger, c *Creator, key []byte, now func() time.Time, releaseDigest, interfaceDigest string) (*JourneyService, error) {
	if l == nil || l.epochGuard == nil || c == nil || c.committed == nil || len(key) < 32 || now == nil || !hexDigest(releaseDigest) || !hexDigest(interfaceDigest) {
		return nil, ErrUnavailable
	}
	return &JourneyService{ledger: l, creator: c, key: append([]byte(nil), key...), now: now, releaseDigest: releaseDigest, interfaceDigest: interfaceDigest}, nil
}
func hexDigest(s string) bool {
	if len(s) != 64 {
		return false
	}
	for _, c := range s {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}
func (s *JourneyService) market(ctx context.Context, id string) (marketSource, error) {
	var m marketSource
	if _, e := amount(id); e != nil {
		return m, e
	}
	tx, e := s.ledger.begin(ctx)
	if e != nil {
		return m, e
	}
	defer func() { _ = tx.Rollback(ctx) }()
	e = tx.QueryRow(ctx, `SELECT nft_id::text,pool,creator,height,block_hash,transaction_hash,transaction_index::text,log_index::text FROM indexer.indexer_canonical_creations_v1 WHERE nft_id=$1::numeric`, id).Scan(&m.NFTID, &m.Pool, &m.Creator, &m.Height, &m.BlockHash, &m.TxHash, &m.TxIndex, &m.LogIndex)
	if e != nil {
		return m, e
	}
	if !address.MatchString(m.Pool) || !address.MatchString(m.Creator) || !hash.MatchString(m.BlockHash) {
		return m, ErrUnavailable
	}
	return m, tx.Commit(ctx)
}
func (s *JourneyService) Preview(ctx context.Context, actor Actor, id string) (FeePreview, error) {
	who, e := wallet(actor.Wallet)
	if e != nil {
		return FeePreview{}, ErrUnauthorized
	}
	m, e := s.market(ctx, id)
	if e != nil {
		return FeePreview{}, e
	}
	p, e := s.creator.Preview(ctx, id, m.Creator)
	if e != nil {
		return FeePreview{}, e
	}
	if p.Pool != m.Pool || m.Height > p.Block.Number {
		return FeePreview{}, ErrConflict
	}
	if p.Owner != who {
		return FeePreview{}, ErrUnauthorized
	}
	return p, nil
}

// claimedHistory reads the admitted canonical raw-log interface. Completeness is
// bound to the same source stream and checkpoint as the creation inventory;
// RPC log windows cannot establish complete history as the chain grows.
func (s *JourneyService) claimedHistory(ctx context.Context, m marketSource, who string, b Checkpoint, recent *[]CreatorClaim) (string, error) {
	if b.Number < m.Height || s.sourceStream == "" {
		return "", ErrUnavailable
	}
	tx, e := s.ledger.begin(ctx)
	if e != nil {
		return "", e
	}
	defer func() { _ = tx.Rollback(ctx) }()
	total := new(big.Int)
	var height, transactionIndex, logIndex int64 = -1, -1, -1
	for {
		rows, err := tx.Query(ctx, `SELECT l.height,l.transaction_index,l.log_index,l.data,l.topics,l.transaction_hash
   FROM indexer.indexer_raw_logs_v1 l
   JOIN indexer.indexer_block_completeness_v1 b ON b.chain_id=l.chain_id AND b.stream_id=$1
    AND b.height=l.height AND b.block_hash=l.block_hash AND b.fetch_complete AND b.required_decode_complete
   WHERE l.chain_id=125 AND l.emitter=$2 AND l.topics->>0=$3 AND l.topics->>1=$4 AND l.topics->>2=$5
    AND l.height BETWEEN $6 AND $7
    AND (l.height,l.transaction_index,l.log_index)>($8,$9,$10)
   ORDER BY l.height,l.transaction_index,l.log_index LIMIT 500`, s.sourceStream, Accumulator,
			accumulator.Events["FeesClaimed"].ID.Hex(), addressTopic(m.Pool), addressTopic(who),
			m.Height, b.Number, height, transactionIndex, logIndex)
		if err != nil {
			return "", err
		}
		count := 0
		for rows.Next() {
			var data, topics []byte
			var txHash string
			if e = rows.Scan(&height, &transactionIndex, &logIndex, &data, &topics, &txHash); e != nil {
				rows.Close()
				return "", e
			}
			var decodedTopics []string
			if !hash.MatchString(txHash) || json.Unmarshal(topics, &decodedTopics) != nil || len(decodedTopics) != 3 || len(data) != 32 {
				rows.Close()
				return "", ErrConflict
			}
			values, err := accumulator.Events["FeesClaimed"].Inputs.NonIndexed().Unpack(data)
			if err != nil || len(values) != 1 {
				rows.Close()
				return "", ErrConflict
			}
			raw := values[0].(*big.Int)
			total.Add(total, raw)
			// The canonical scan is ascending. Retain only the last five payments per NFT.
			if recent != nil {
				if len(*recent) == 5 {
					copy(*recent, (*recent)[1:])
					*recent = (*recent)[:4]
				}
				*recent = append(*recent, CreatorClaim{TransactionHash: txHash, AmountRaw: raw.String()})
			}
			count++
		}
		e = rows.Err()
		rows.Close()
		if e != nil {
			return "", e
		}
		if count < 500 {
			break
		}
	}
	if e = tx.Commit(ctx); e != nil {
		return "", e
	}
	return total.String(), nil
}

// indexedOwner selects the last canonical NFT transfer at the pinned height,
// including the mint. The creation's historical creator is not owner authority.
func (s *JourneyService) indexedOwner(ctx context.Context, m marketSource, b Checkpoint) (string, error) {
	id, e := amount(m.NFTID)
	if e != nil {
		return "", e
	}
	tx, e := s.ledger.begin(ctx)
	if e != nil {
		return "", e
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var topic string
	e = tx.QueryRow(ctx, `SELECT l.topics->>2 FROM indexer.indexer_raw_logs_v1 l
  JOIN indexer.indexer_block_completeness_v1 b ON b.chain_id=l.chain_id AND b.stream_id=$1
   AND b.height=l.height AND b.block_hash=l.block_hash AND b.fetch_complete AND b.required_decode_complete
  WHERE l.chain_id=125 AND l.emitter=$2 AND l.topics->>0=$3 AND l.topics->>3=$4
   AND jsonb_array_length(l.topics)=4 AND l.height<=$5
  ORDER BY l.height DESC,l.transaction_index DESC,l.log_index DESC LIMIT 1`, s.sourceStream, NFT,
		nft.Events["Transfer"].ID.Hex(), common.BigToHash(id).Hex(), b.Number).Scan(&topic)
	if e == pgx.ErrNoRows {
		return "", ErrUnavailable
	}
	if e != nil {
		return "", e
	}
	if !hash.MatchString(topic) || !strings.HasPrefix(topic, "0x000000000000000000000000") {
		return "", ErrConflict
	}
	owner := "0x" + topic[26:]
	return owner, tx.Commit(ctx)
}
func (s *JourneyService) cursor(c rewardCursor) string {
	raw, _ := json.Marshal(c)
	mac := hmac.New(sha256.New, s.key)
	mac.Write(raw)
	return base64.RawURLEncoding.EncodeToString(raw) + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}
func (s *JourneyService) decodeCursor(token, who, program string) (rewardCursor, error) {
	c, e := s.verifiedCursor(token, who, program)
	if e != nil {
		return c, e
	}
	if !hash.MatchString(c.Block.Hash) {
		return c, ErrInvalid
	}
	if _, e = amount(c.After); e != nil {
		return c, e
	}
	return c, nil
}

// verifiedCursor checks the signature and the binding of a reward cursor to
// the wallet, the program, the resource and the interface; each page reader
// checks its own position fields.
func (s *JourneyService) verifiedCursor(token, who, program string) (rewardCursor, error) {
	var c rewardCursor
	if len(token) > 2048 {
		return c, ErrInvalid
	}
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return c, ErrInvalid
	}
	raw, e := base64.RawURLEncoding.DecodeString(parts[0])
	if e != nil {
		return c, ErrInvalid
	}
	sig, e := base64.RawURLEncoding.DecodeString(parts[1])
	if e != nil {
		return c, ErrInvalid
	}
	mac := hmac.New(sha256.New, s.key)
	mac.Write(raw)
	if !hmac.Equal(mac.Sum(nil), sig) || json.Unmarshal(raw, &c) != nil || c.Wallet != who || c.Program != program || c.Resource != "rewards" || c.SchemaMajor != 2 || c.Interface != s.interfaceDigest || c.Expires < s.now().Unix() {
		return c, ErrInvalid
	}
	return c, nil
}

// cashbackRewards pages the wallet's cashback awards from the reward ledger
// that the referral campaigns' cashback accrual writes. The ledger is the
// source of these rows: the page reads no node and names no chain position.
// Only a funded award that is not yet paid is claimable, and a paid award
// counts as claimed; an unfunded award has earned nothing payable yet.
func (s *JourneyService) cashbackRewards(ctx context.Context, who, cursor string, limit int, includeSummary bool) (RewardPage, error) {
	out := RewardPage{Items: []iface.Reward{}}
	after := ""
	if cursor != "" {
		c, e := s.verifiedCursor(cursor, who, cashbackProgram)
		if e != nil {
			return out, e
		}
		if c.Block != (Checkpoint{}) || !identifier.MatchString(c.After) || !strings.HasPrefix(c.After, cashbackProgram+":") {
			return out, ErrInvalid
		}
		after = c.After
	}
	rewardStage(ctx, 0, "store")
	tx, e := s.ledger.begin(ctx)
	if e != nil {
		return out, e
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rows, e := tx.Query(ctx, `SELECT identity,asset,payable::text,status FROM l18_awards WHERE beneficiary=$1 AND kind='cashback' AND identity>$2 ORDER BY identity LIMIT $3`, who, after, limit+1)
	if e != nil {
		return out, e
	}
	for rows.Next() {
		var identity, asset, payable, status string
		if e = rows.Scan(&identity, &asset, &payable, &status); e != nil {
			rows.Close()
			return out, e
		}
		if _, err := amount(payable); err != nil || !address.MatchString(asset) || !identifier.MatchString(identity) {
			rows.Close()
			return out, ErrConflict
		}
		claimable, claimed := "0", "0"
		switch status {
		case "funded":
			claimable = payable
		case "paid":
			claimed = payable
		case "unfunded", "pending_review", "pending_investigation":
		default:
			rows.Close()
			return out, ErrConflict
		}
		out.Items = append(out.Items, iface.Reward{AssetAddress: asset, ClaimableRaw: iface.UInt256(claimable), ClaimedRaw: iface.AggregateUInt(claimed), EarnedRaw: iface.AggregateUInt(payable), ProgramId: cashbackProgram, RewardId: identity, Wallet: who})
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return out, e
	}
	if includeSummary {
		summary, e := s.ledger.summary(ctx, tx, who, cashbackProgram, "")
		if e != nil {
			return out, e
		}
		out.Summary = &summary
	}
	if e = tx.Commit(ctx); e != nil {
		return out, e
	}
	if len(out.Items) > limit {
		out.Items = out.Items[:limit]
		token := s.cursor(rewardCursor{Wallet: who, Program: cashbackProgram, After: out.Items[limit-1].RewardId, Expires: s.now().Add(15 * time.Minute).Unix(), Resource: "rewards", SchemaMajor: 2, Interface: s.interfaceDigest})
		out.NextCursor = &token
	}
	return out, nil
}
func (s *JourneyService) rewardCandidates(ctx context.Context, who string, b Checkpoint, after string) ([]marketSource, error) {
	tx, e := s.ledger.begin(ctx)
	if e != nil {
		return nil, e
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rows, e := tx.Query(ctx, `SELECT c.nft_id::text,c.pool,c.creator,c.height,c.block_hash,c.transaction_hash,c.transaction_index::text,c.log_index::text,c.token
   FROM indexer.indexer_canonical_creations_v1 c
   WHERE c.nft_id>$1::numeric AND c.height<=$2 AND (
    EXISTS (SELECT 1 FROM indexer.indexer_raw_logs_v1 l
     JOIN indexer.indexer_block_completeness_v1 b ON b.chain_id=l.chain_id AND b.stream_id=$3
      AND b.height=l.height AND b.block_hash=l.block_hash AND b.fetch_complete AND b.required_decode_complete
     WHERE l.chain_id=125 AND l.emitter=$4 AND l.topics->>0=$5 AND l.topics->>2=$6
      AND jsonb_array_length(l.topics)=4 AND l.height<=$2
      AND CASE WHEN l.topics->>3 ~ '^0x[0-9a-f]{64}$' THEN (l.topics->>3)::numeric END=c.nft_id)
    OR EXISTS (SELECT 1 FROM indexer.indexer_raw_logs_v1 l
     JOIN indexer.indexer_block_completeness_v1 b ON b.chain_id=l.chain_id AND b.stream_id=$3
      AND b.height=l.height AND b.block_hash=l.block_hash AND b.fetch_complete AND b.required_decode_complete
     WHERE l.chain_id=125 AND l.emitter=$7 AND l.topics->>0=$8
      AND l.topics->>1='0x000000000000000000000000'||lower(substr(c.pool,3)) AND l.topics->>2=$6 AND l.height<=$2))
   ORDER BY c.nft_id LIMIT 100`, after, b.Number, s.sourceStream, NFT, nft.Events["Transfer"].ID.Hex(), addressTopic(who),
		Accumulator, accumulator.Events["FeesClaimed"].ID.Hex())
	if e != nil {
		return nil, e
	}
	batch := []marketSource{}
	for rows.Next() {
		var m marketSource
		if e = rows.Scan(&m.NFTID, &m.Pool, &m.Creator, &m.Height, &m.BlockHash, &m.TxHash, &m.TxIndex, &m.LogIndex, &m.Token); e != nil {
			rows.Close()
			return nil, e
		}
		batch = append(batch, m)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return nil, e
	}
	if e = tx.Commit(ctx); e != nil {
		return nil, e
	}
	return batch, nil
}
func (s *JourneyService) Rewards(ctx context.Context, actor Actor, program, cursor string, limit int) (RewardPage, error) {
	return s.rewards(ctx, actor, program, cursor, limit, false)
}

func (s *JourneyService) rewards(ctx context.Context, actor Actor, program, cursor string, limit int, includeSummary bool) (RewardPage, error) {
	out := RewardPage{Items: []iface.Reward{}}
	who, e := wallet(actor.Wallet)
	if e != nil {
		return out, ErrUnauthorized
	}
	if limit < 1 || limit > 100 || program != "" && program != "creator_fees" && program != cashbackProgram {
		return out, ErrInvalid
	}
	if program == cashbackProgram {
		return s.cashbackRewards(ctx, who, cursor, limit, includeSummary)
	}
	rewardStage(ctx, 0, "checkpoint")
	b, e := s.sourceCheckpoint(ctx)
	if e != nil {
		return out, e
	}
	sourceBlock := b
	after := "0"
	if cursor != "" {
		c, e := s.decodeCursor(cursor, who, program)
		if e != nil {
			return out, e
		}
		after = c.After
		b = c.Block
	}
	pinned := *s.creator
	pinned.committed = func(context.Context) (Checkpoint, error) { return b, nil }
	if b != sourceBlock {
		if _, e = pinned.checkpoint(ctx); e != nil {
			return out, e
		}
	}
	pinned.checked = &b
	// Read wallet candidates in bounded pages, but page the wallet's rewards.
	// Unrelated markets need no live contract read and cannot consume a page slot.
	type relevantMarket struct {
		recent  []CreatorClaim
		source  marketSource
		claimed string
		owner   string
	}
	rewardStage(ctx, 0, "store")
	sources := []relevantMarket{}
	scanAfter := after
	for len(sources) <= limit {
		batch, err := s.rewardCandidates(ctx, who, b, scanAfter)
		if err != nil {
			return out, err
		}
		for _, m := range batch {
			scanAfter = m.NFTID
			owner, err := s.indexedOwner(ctx, m, b)
			if err != nil {
				return out, err
			}
			var recent []CreatorClaim
			claimed, err := s.claimedHistory(ctx, m, who, b, &recent)
			if err != nil {
				return out, err
			}
			if owner == who || claimed != "0" {
				sources = append(sources, relevantMarket{recent, m, claimed, owner})
				rewardStage(ctx, min(len(sources), limit), "store")
			}
			if len(sources) > limit {
				break
			}
		}
		if len(batch) < 100 {
			break
		}
	}
	more := len(sources) > limit
	if more {
		sources = sources[:limit]
	}
	markets := make([]marketSource, len(sources))
	for i, relevant := range sources {
		markets[i] = relevant.source
	}
	previews, e := pinned.previewPage(ctx, b, markets)
	if e != nil {
		return out, e
	}
	out.CreatorMarkets = make(map[string]CreatorMarket, len(sources))
	for i, relevant := range sources {
		m := relevant.source
		p := previews[i]
		if p.Pool != m.Pool || p.Owner != relevant.owner {
			return out, ErrConflict
		}
		out.CreatorMarkets["creator:"+m.NFTID] = CreatorMarket{Pool: m.Pool, Token: m.Token}
		if len(relevant.recent) > 0 {
			if out.RecentClaims == nil {
				out.RecentClaims = make(map[string][]CreatorClaim)
			}
			out.RecentClaims["creator:"+m.NFTID] = relevant.recent
		}
		claimed := relevant.claimed
		claimableRaw := "0"
		if p.Owner == who {
			switch p.Capability.Strategy {
			case eventClaim:
				if !p.Capability.Available {
					return out, ErrUnavailable
				}
				claimableRaw = p.ClaimableRaw
			case "BURN", "AIRDROP", "LP_REWARDS":
				// These fees have a different disposition. Keep creator claim
				// history, but leave epoch entitlements on the epoch route.
			default:
				return out, ErrUnavailable
			}
		}
		earned, _ := new(big.Int).SetString(claimed, 10)
		claimable, _ := amount(claimableRaw)
		earned.Add(earned, claimable)
		out.Items = append(out.Items, iface.Reward{AssetAddress: USDL, ClaimableRaw: iface.UInt256(claimableRaw), ClaimedRaw: iface.AggregateUInt(claimed), EarnedRaw: iface.AggregateUInt(earned.String()), ProgramId: "creator_fees", RewardId: "creator:" + m.NFTID, Wallet: who, SourcePosition: &iface.ChainPosition{ChainId: "125", Height: iface.UInt256(strconv.FormatUint(m.Height, 10)), BlockHash: m.BlockHash, TransactionHash: m.TxHash, TransactionIndex: iface.UInt256(m.TxIndex), LogIndex: iface.UInt256(m.LogIndex)}})
	}
	out.Block = b
	if more && len(sources) > 0 {
		token := s.cursor(rewardCursor{Wallet: who, Program: program, After: sources[len(sources)-1].source.NFTID, Block: b, Expires: s.now().Add(15 * time.Minute).Unix(), Resource: "rewards", SchemaMajor: 2, Interface: s.interfaceDigest})
		out.NextCursor = &token
	}
	return out, nil
}
func (s *JourneyService) Prepare(ctx context.Context, actor Actor, key string, request iface.RewardClaimBody, requestID string) ([]byte, error) {
	who, e := wallet(actor.Wallet)
	if e != nil {
		return nil, ErrUnauthorized
	}
	if !requestUUID.MatchString(key) || !requestUUID.MatchString(requestID) {
		return nil, ErrInvalid
	}
	if len(request.RewardIds) != 1 {
		return nil, &CapabilityError{"batch_claim", "Deployed contract supports one NFT per claim"}
	}
	recipient, e := wallet(request.Recipient)
	if e != nil {
		return nil, e
	}
	if recipient != who {
		return nil, &CapabilityError{"alternate_claim_recipient", "Deployed claimFees sends funds to the verified NFT owner"}
	}
	id := strings.TrimPrefix(request.RewardIds[0], "creator:")
	if "creator:"+id != request.RewardIds[0] {
		return nil, ErrUnavailable
	}
	if _, e = amount(id); e != nil {
		return nil, e
	}
	key = strings.ToLower(key)
	digest := fingerprint(struct {
		Actor, Method, Path string
		Body                iface.RewardClaimBody
	}{who, "POST", "/v2/me/rewards:prepare-claim", request})
	tx, e := s.ledger.begin(ctx)
	if e != nil {
		return nil, e
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, e = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, who+":"+key); e != nil {
		return nil, e
	}
	var previousDigest string
	var previous []byte
	var expires time.Time
	var release, contract string
	e = tx.QueryRow(ctx, `SELECT digest,response,expires_at,release_digest,interface_digest FROM l18_requests WHERE actor=$1 AND request_key=$2`, who, key).Scan(&previousDigest, &previous, &expires, &release, &contract)
	if e == nil {
		if previousDigest != digest {
			return nil, ErrConflict
		}
		if !s.now().Before(expires) || release != s.releaseDigest || contract != s.interfaceDigest {
			return nil, &CapabilityError{"expired_claim_preparation", "Claim preparation expired or its admitted deployment changed"}
		}
		var historical, pool string
		if e = tx.QueryRow(ctx, `SELECT creator,pool FROM indexer.indexer_canonical_creations_v1 WHERE nft_id=$1::numeric`, id).Scan(&historical, &pool); e != nil {
			return nil, e
		}
		fresh, err := s.creator.PrepareClaim(ctx, id, who, historical)
		if err != nil {
			return nil, err
		}
		if fresh.Preview.Pool != pool {
			return nil, ErrConflict
		}
		return previous, tx.Commit(ctx)
	}
	if e != pgx.ErrNoRows {
		return nil, e
	}
	var m marketSource
	e = tx.QueryRow(ctx, `SELECT nft_id::text,pool,creator,height,block_hash,transaction_hash,transaction_index::text,log_index::text FROM indexer.indexer_canonical_creations_v1 WHERE nft_id=$1::numeric`, id).Scan(&m.NFTID, &m.Pool, &m.Creator, &m.Height, &m.BlockHash, &m.TxHash, &m.TxIndex, &m.LogIndex)
	if e != nil {
		return nil, e
	}
	call, e := s.creator.PrepareClaim(ctx, id, who, m.Creator)
	if e != nil {
		return nil, e
	}
	if call.Preview.Pool != m.Pool {
		return nil, ErrConflict
	}
	rewardStage(ctx, 1, "gas")
	var units hexutil.Uint64
	if e = nodeCall(ctx, s.creator.rpc, &units, "eth_estimateGas", map[string]any{"from": who, "to": call.To, fieldData: call.Data, "value": "0x0"}, map[string]any{fieldBlockHash: call.Preview.Block.Hash, fieldRequireCanonical: true}); e != nil {
		return nil, e
	}
	if units == 0 {
		return nil, ErrUnavailable
	}
	var price hexutil.Big
	if e = nodeCall(ctx, s.creator.rpc, &price, "eth_gasPrice"); e != nil {
		return nil, e
	}
	if (*big.Int)(&price).Sign() <= 0 {
		return nil, ErrUnavailable
	}
	cost := new(big.Int).Mul(new(big.Int).SetUint64(uint64(units)), (*big.Int)(&price))
	if cost.BitLen() > 256 {
		return nil, ErrInvalid
	}
	gas := iface.UInt256(strconv.FormatUint(uint64(units), 10))
	response := PreparedReward{Data: PreparedRewardData{iface.RewardClaimData{EstimatedGasPaxRaw: iface.UInt256(cost.String()), TransactionRequest: iface.TransactionRequest{ChainId: "125", Data: call.Data, From: who, GasLimitRaw: &gas, To: call.To, ValueRaw: "0"}}, time.Unix(call.ExpiresAt, 0).UTC().Format("2006-01-02T15:04:05.000Z")}, GeneratedAt: s.now().UTC().Format("2006-01-02T15:04:05.000Z"), Quality: "complete", RequestID: requestID, Watermark: s.watermark(call.Preview.Block)}
	raw, e := json.Marshal(response)
	if e != nil {
		return nil, e
	}
	if e = iface.ValidateJSON("RewardClaimResponse", raw); e != nil {
		return nil, e
	}
	_, e = tx.Exec(ctx, `INSERT INTO l18_requests(actor,request_key,digest,method,path,response,expires_at,release_digest,interface_digest) VALUES($1,$2,$3,'POST','/v2/me/rewards:prepare-claim',$4,$5,$6,$7)`, who, key, digest, raw, time.Unix(call.ExpiresAt, 0), s.releaseDigest, s.interfaceDigest)
	if e != nil {
		return nil, e
	}
	audit := struct {
		Actor, Key, Digest, Release, Interface string
		Block                                  Checkpoint
	}{who, key, digest, s.releaseDigest, s.interfaceDigest, call.Preview.Block}
	if e = emit(ctx, tx, "prepare:"+who+":"+key, "reward.claim_prepared", audit); e != nil {
		return nil, e
	}
	if _, e = tx.Exec(ctx, `INSERT INTO l18_audit(identity,actor,action,reason,payload) VALUES($1,$2,'prepare_claim','wallet signs and broadcasts',$3)`, who+":"+key, who, raw); e != nil {
		return nil, e
	}
	return raw, tx.Commit(ctx)
}

type CommunityAuthority struct {
	State             string     `json:"state"`
	Owner             string     `json:"owner"`
	HistoricalCreator string     `json:"historicalCreator"`
	Sharing           Capability `json:"sharing"`
	Block             Checkpoint `json:"block"`
}

func (s *JourneyService) CommunityAuthority(ctx context.Context, nftID string, approvedMultisigs []string) (CommunityAuthority, error) {
	m, e := s.market(ctx, nftID)
	if e != nil {
		return CommunityAuthority{}, e
	}
	p, e := s.creator.Preview(ctx, nftID, m.Creator)
	if e != nil {
		return CommunityAuthority{}, e
	}
	if p.Pool != m.Pool {
		return CommunityAuthority{}, ErrConflict
	}
	out := CommunityAuthority{State: statusProposed, Owner: p.Owner, HistoricalCreator: m.Creator, Sharing: SharingCapability(), Block: p.Block}
	for _, configured := range approvedMultisigs {
		w, e := wallet(configured)
		if e != nil {
			return CommunityAuthority{}, e
		}
		if w == p.Owner {
			out.State = "active"
			return out, nil
		}
	}
	if p.Owner != m.Creator {
		out.State = "proof_pending"
	}
	return out, nil
}
func (s *JourneyService) HolderEntitlement(ctx context.Context, actor Actor, nftID, epoch string) (Entitlement, error) {
	who, e := wallet(actor.Wallet)
	if e != nil {
		return Entitlement{}, ErrUnauthorized
	}
	m, e := s.market(ctx, nftID)
	if e != nil {
		return Entitlement{}, e
	}
	return s.ledger.EpochEntitlement(ctx, s.creator, m.Pool, epoch, who)
}
func (s *JourneyService) PrepareHolderClaim(ctx context.Context, actor Actor, nftID, epoch string) (PreparedEpochCall, error) {
	who, e := wallet(actor.Wallet)
	if e != nil {
		return PreparedEpochCall{}, ErrUnauthorized
	}
	m, e := s.market(ctx, nftID)
	if e != nil {
		return PreparedEpochCall{}, e
	}
	call, e := s.ledger.PrepareEpochClaim(ctx, s.creator, nftID, epoch, who)
	if e != nil {
		return PreparedEpochCall{}, e
	}
	if call.Entitlement.Pool != m.Pool {
		return PreparedEpochCall{}, ErrConflict
	}
	return call, nil
}

func (s *JourneyService) WithSourceStream(stream string) (*JourneyService, error) {
	if s == nil || !identifier.MatchString(stream) {
		return nil, ErrInvalid
	}
	next := *s
	next.sourceStream = stream
	return &next, nil
}
func (s *JourneyService) sourceCheckpoint(ctx context.Context) (Checkpoint, error) {
	if s.sourceStream == "" {
		return Checkpoint{}, fmt.Errorf("%w: canonical creation stream binding required", ErrUnavailable)
	}
	tx, e := s.ledger.begin(ctx)
	if e != nil {
		return Checkpoint{}, e
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var raw, typed int64
	e = tx.QueryRow(ctx, `SELECT raw_complete_height,typed_complete_height FROM indexer.indexer_ingest_watermarks_v1 WHERE chain_id=125 AND stream_id=$1`, s.sourceStream).Scan(&raw, &typed)
	if e != nil {
		return Checkpoint{}, e
	}
	if typed < 1 || raw < typed {
		return Checkpoint{}, ErrUnavailable
	}
	var blockHash string
	var fetched, decoded bool
	e = tx.QueryRow(ctx, `SELECT block_hash,fetch_complete,required_decode_complete FROM indexer.indexer_block_completeness_v1 WHERE chain_id=125 AND stream_id=$1 AND height=$2`, s.sourceStream, typed).Scan(&blockHash, &fetched, &decoded)
	if e != nil {
		return Checkpoint{}, e
	}
	if !fetched || !decoded || !hash.MatchString(blockHash) {
		return Checkpoint{}, ErrUnavailable
	}
	if e = tx.Commit(ctx); e != nil {
		return Checkpoint{}, e
	}
	b := Checkpoint{uint64(typed), blockHash}
	pinned := *s.creator
	pinned.committed = func(context.Context) (Checkpoint, error) { return b, nil }
	return pinned.checkpoint(ctx)
}
func (s *JourneyService) watermark(b Checkpoint) *iface.Watermark {
	if b.Number == 0 {
		return nil
	}
	revision := strconv.FormatUint(b.Number, 10)
	return &iface.Watermark{ChainId: "125", Height: iface.UInt256(revision), BlockHash: b.Hash, ProjectionRevision: iface.PositiveUInt256(revision), ObservedAt: s.now().UTC().Format("2006-01-02T15:04:05.000Z"), Integrity: "healthy"}
}

type CapabilityError struct {
	Capability string
	Reason     string
}

func (e *CapabilityError) Error() string { return e.Reason }
func (e *CapabilityError) Unwrap() error { return ErrUnavailable }
func (s *JourneyService) Strategy(ctx context.Context, actor Actor, nftID string, selected uint8) (Capability, error) {
	preview, e := s.Preview(ctx, actor, nftID)
	if e != nil {
		return Capability{}, e
	}
	supported, e := s.creator.read(ctx, preview.Block, Accumulator, accumulator, "supportsAirdrop", common.HexToAddress(preview.Pool))
	if e != nil {
		return Capability{}, e
	}
	return StrategyCapability(selected, supported.(bool)), nil
}

type CommunityWatcher struct {
	journey      *JourneyService
	approved     map[string]bool
	policyDigest string
}

func NewCommunityWatcher(journey *JourneyService, approvedMultisigs []string) (*CommunityWatcher, error) {
	if journey == nil || len(approvedMultisigs) > 64 {
		return nil, ErrInvalid
	}
	w := &CommunityWatcher{journey: journey, approved: map[string]bool{}}
	configured := []string{}
	for _, value := range approvedMultisigs {
		actor, e := wallet(value)
		if e != nil {
			return nil, e
		}
		if w.approved[actor] {
			return nil, ErrInvalid
		}
		w.approved[actor] = true
		configured = append(configured, actor)
	}
	sort.Strings(configured)
	w.policyDigest = fingerprint(configured)
	return w, nil
}
func (w *CommunityWatcher) Observe(ctx context.Context, request, nftID string) (CommunityAuthority, error) {
	if !requestUUID.MatchString(request) {
		return CommunityAuthority{}, ErrInvalid
	}
	if _, e := amount(nftID); e != nil {
		return CommunityAuthority{}, e
	}
	tx, e := w.journey.ledger.begin(ctx)
	if e != nil {
		return CommunityAuthority{}, e
	}
	defer func() { _ = tx.Rollback(ctx) }()
	creator := w.journey.creator
	pass, scoped := ctx.Value(communityPassKey{}).(communityPass)
	if scoped {
		creator = pass.creator
	}
	payload := struct{ NFT, Policy string }{nftID, w.policyDigest}
	duplicate, e := inbox(ctx, tx, "community:"+request, payload)
	if e != nil {
		return CommunityAuthority{}, e
	}
	if duplicate {
		var raw []byte
		e = tx.QueryRow(ctx, `SELECT payload FROM l18_community_history WHERE request_id=$1`, request).Scan(&raw)
		if e != nil {
			return CommunityAuthority{}, e
		}
		var out CommunityAuthority
		if json.Unmarshal(raw, &out) != nil {
			return CommunityAuthority{}, ErrConflict
		}
		return out, tx.Commit(ctx)
	}
	if _, e = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, "community:"+nftID); e != nil {
		return CommunityAuthority{}, e
	}
	var historical, pool string
	e = tx.QueryRow(ctx, `SELECT creator,pool FROM indexer.indexer_canonical_creations_v1 WHERE nft_id=$1::numeric`, nftID).Scan(&historical, &pool)
	if e != nil {
		return CommunityAuthority{}, e
	}
	// A pass that already read this owner at its checkpoint hands the read
	// over; only an ownership change is read again.
	preview, reused := pass.owners[nftID]
	if !reused {
		if preview, e = creator.Preview(ctx, nftID, historical); e != nil {
			return CommunityAuthority{}, e
		}
	}
	if preview.Pool != pool {
		return CommunityAuthority{}, ErrConflict
	}
	state := statusProposed
	if preview.Owner != historical {
		state = "proof_pending"
	}
	if w.approved[preview.Owner] {
		state = "active"
	} else {
		var active bool
		if e = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM l18_community_history WHERE nft_id=$1::numeric AND state='active')`, nftID).Scan(&active); e != nil {
			return CommunityAuthority{}, e
		}
		if active {
			state = "revoked"
		}
	}
	out := CommunityAuthority{State: state, Owner: preview.Owner, HistoricalCreator: historical, Sharing: SharingCapability(), Block: preview.Block}
	raw, e := json.Marshal(out)
	if e != nil {
		return CommunityAuthority{}, e
	}
	_, e = tx.Exec(ctx, `INSERT INTO l18_community_history(request_id,nft_id,state,owner,policy_digest,service_identity,block_number,block_hash,payload) VALUES($1,$2::numeric,$3,$4,$5,$6,$7,$8,$9)`, request, nftID, state, preview.Owner, w.policyDigest, w.journey.ledger.service, preview.Block.Number, preview.Block.Hash, raw)
	if e != nil {
		return CommunityAuthority{}, e
	}
	if e = emit(ctx, tx, "community:"+request, "reward.community_authority", out); e != nil {
		return CommunityAuthority{}, e
	}
	return out, tx.Commit(ctx)
}

// communityPassKey binds the Observe calls of one RunOnce pass to that pass's
// checkpoint and to the owner reads it already made.
type communityPassKey struct{}

type communityPass struct {
	creator *Creator
	owners  map[string]FeePreview
}

// RunOnce scans a bounded batch of creations. The pass reads one committed
// checkpoint and verifies the deployed runtime once, then reads every owner at
// that checkpoint; a creation is read a second time only when its owner moved.
func (w *CommunityWatcher) RunOnce(ctx context.Context) error {
	tx, e := w.journey.ledger.begin(ctx)
	if e != nil {
		return e
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rows, e := tx.Query(ctx, `SELECT c.nft_id::text,c.creator,c.pool FROM indexer.indexer_canonical_creations_v1 c LEFT JOIN l18_community_scan s ON s.nft_id=c.nft_id ORDER BY s.checked_at NULLS FIRST,c.nft_id LIMIT 32`)
	if e != nil {
		return e
	}
	type source struct{ ID, Creator, Pool string }
	sources := []source{}
	for rows.Next() {
		var item source
		if e = rows.Scan(&item.ID, &item.Creator, &item.Pool); e != nil {
			rows.Close()
			return e
		}
		sources = append(sources, item)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return e
	}
	if e = tx.Commit(ctx); e != nil {
		return e
	}
	if len(sources) == 0 {
		return nil
	}
	pinned := *w.journey.creator
	block, e := pinned.checkpoint(ctx)
	if e != nil {
		return e
	}
	pinned.checked = &block
	pass := communityPass{creator: &pinned, owners: map[string]FeePreview{}}
	ctx = context.WithValue(ctx, communityPassKey{}, pass)
	checkedIDs := make([]string, 0, len(sources))
	flushChecked := func() error {
		if len(checkedIDs) == 0 {
			return nil
		}
		checked, e := w.journey.ledger.begin(ctx)
		if e != nil {
			return e
		}
		defer func() { _ = checked.Rollback(ctx) }()
		if _, e = checked.Exec(ctx, `INSERT INTO l18_community_scan(nft_id)
SELECT DISTINCT value::numeric FROM unnest($1::text[]) AS value
ON CONFLICT(nft_id) DO UPDATE SET checked_at=clock_timestamp()`, checkedIDs); e != nil {
			return e
		}
		return checked.Commit(ctx)
	}
	finish := func(runErr error) error {
		if flushErr := flushChecked(); flushErr != nil {
			return errors.Join(runErr, flushErr)
		}
		return runErr
	}
	for _, item := range sources {
		preview, e := pinned.Preview(ctx, item.ID, item.Creator)
		if e != nil {
			return finish(e)
		}
		if preview.Pool != item.Pool {
			return finish(ErrConflict)
		}
		checked, e := w.journey.ledger.begin(ctx)
		if e != nil {
			return finish(e)
		}
		var owner, policyDigest string
		e = checked.QueryRow(ctx, `SELECT owner,policy_digest FROM l18_community_history WHERE nft_id=$1::numeric ORDER BY revision DESC LIMIT 1`, item.ID).Scan(&owner, &policyDigest)
		if e != nil && e != pgx.ErrNoRows {
			_ = checked.Rollback(ctx)
			return finish(e)
		}
		changed := e == pgx.ErrNoRows || owner != preview.Owner || policyDigest != w.policyDigest
		transferred := e == nil && owner != preview.Owner
		if e = checked.Commit(ctx); e != nil {
			return finish(e)
		}
		if transferred {
			delete(pass.owners, item.ID)
		} else {
			pass.owners[item.ID] = preview
		}
		if changed {
			if _, e = w.Observe(ctx, uuid.NewString(), item.ID); e != nil {
				return finish(e)
			}
		}
		checkedIDs = append(checkedIDs, item.ID)
	}
	return finish(nil)
}
