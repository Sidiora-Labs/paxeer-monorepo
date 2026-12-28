package receipt

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"strconv"
	"strings"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/checked"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	types "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

var ErrQualification = errors.New("receipt qualification rejected")
var ErrBinding = errors.New("qualified receipt binding mismatch")

const maxBundleBytes = decode.MaxBlockLogBytes
const maxDocumentBytes = 32 << 20

type Bundle struct {
	Receipt        *types.Receipt
	Transaction    *types.Transaction
	Header         *types.Header
	PrepayReceipts []*types.Receipt
	// BlockHash is the authority-issued identity of the containing block. On
	// Ethereum-hash chains it equals Header.Hash(); on CometBFT-backed chains it
	// is the node-reported consensus hash. Zero means Header.Hash().
	BlockHash common.Hash `json:",omitempty"`
}
type StablePoolMetadata struct {
	Pool, Token, Settlement                                    common.Address
	TokenDecimals, SettlementDecimals                          uint8
	DeploymentID, ABIRevision, EmitterCodeEpoch, PoolCodeEpoch string
	BlockHash                                                  common.Hash
}
type Qualification interface {
	ValidateReceipt(context.Context, Bundle) error
	StableMetadata(context.Context, common.Address, common.Hash) (StablePoolMetadata, error)
	ExecutionPolicy(context.Context, Bundle, uint32) (accounting.ExecutionPolicy, error)
}
type signedDomainQualification interface {
	ValidateSignedDomain(context.Context, Bundle) error
}
type provenanceQualification interface {
	SourceProvenance(context.Context, Bundle, common.Address) (accounting.Provenance, error)
}
type issuance struct {
	nonce   [32]byte
	digest  [32]byte
	receipt *QualifiedReceipt
}
type QualifiedReceipt struct {
	issuer     *issuance
	bundle     Bundle
	sender     string
	fills      []accounting.FillV1
	events     []*decode.Event
	envelopes  []*decode.DecodedEnvelope
	provenance map[string]accounting.Provenance
	selected   map[uint32]bool
	omitted    []OmittedTrade
}

func digest(v any) ([32]byte, error) {
	raw, err := json.Marshal(v)
	if err != nil || len(raw) > maxDocumentBytes {
		return [32]byte{}, ErrQualification
	}
	return sha256.Sum256(raw), nil
}

// provenanceHeaderDigest preserves the header encoding used by the original
// rpc-code-epoch-v1 producer, independently of the current RPC JSON codec.
func provenanceHeaderDigest(header *types.Header) ([32]byte, error) {
	return provenanceHeaderDigestForCodec(header, provenanceHeaderGeth1173)
}

type provenanceHeaderCodec uint8

const (
	provenanceHeaderGeth1173 provenanceHeaderCodec = iota
	provenanceHeaderGeth1174
)

func provenanceHeaderDigestForCodec(header *types.Header, codec provenanceHeaderCodec) ([32]byte, error) {
	if header == nil || (codec != provenanceHeaderGeth1173 && codec != provenanceHeaderGeth1174) {
		return [32]byte{}, ErrQualification
	}
	raw, err := json.Marshal(struct {
		ParentHash          common.Hash      `json:"parentHash"`
		UncleHash           common.Hash      `json:"sha3Uncles"`
		Coinbase            common.Address   `json:"miner"`
		Root                common.Hash      `json:"stateRoot"`
		TxHash              common.Hash      `json:"transactionsRoot"`
		ReceiptHash         common.Hash      `json:"receiptsRoot"`
		Bloom               types.Bloom      `json:"logsBloom"`
		Difficulty          *hexutil.Big     `json:"difficulty"`
		Number              *hexutil.Big     `json:"number"`
		GasLimit            hexutil.Uint64   `json:"gasLimit"`
		GasUsed             hexutil.Uint64   `json:"gasUsed"`
		Time                hexutil.Uint64   `json:"timestamp"`
		Extra               hexutil.Bytes    `json:"extraData"`
		MixDigest           common.Hash      `json:"mixHash"`
		Nonce               types.BlockNonce `json:"nonce"`
		BaseFee             *hexutil.Big     `json:"baseFeePerGas"`
		WithdrawalsHash     *common.Hash     `json:"withdrawalsRoot"`
		BlobGasUsed         *hexutil.Uint64  `json:"blobGasUsed"`
		ExcessBlobGas       *hexutil.Uint64  `json:"excessBlobGas"`
		ParentBeaconRoot    *common.Hash     `json:"parentBeaconBlockRoot"`
		RequestsHash        *common.Hash     `json:"requestsHash"`
		BlockAccessListHash *common.Hash     `json:"balHash"`
		SlotNumber          *hexutil.Uint64  `json:"slotNumber"`
		Hash                common.Hash      `json:"hash"`
	}{header.ParentHash, header.UncleHash, header.Coinbase, header.Root,
		header.TxHash, header.ReceiptHash, header.Bloom, (*hexutil.Big)(header.Difficulty),
		(*hexutil.Big)(header.Number), hexutil.Uint64(header.GasLimit), hexutil.Uint64(header.GasUsed),
		hexutil.Uint64(header.Time), hexutil.Bytes(header.Extra), header.MixDigest, header.Nonce,
		(*hexutil.Big)(header.BaseFee), header.WithdrawalsHash, (*hexutil.Uint64)(header.BlobGasUsed),
		(*hexutil.Uint64)(header.ExcessBlobGas), header.ParentBeaconRoot, header.RequestsHash,
		header.BlockAccessListHash, (*hexutil.Uint64)(header.SlotNumber), header.Hash()})
	if err != nil || len(raw) > maxDocumentBytes {
		return [32]byte{}, ErrQualification
	}
	if codec == provenanceHeaderGeth1174 {
		raw = bytes.Replace(raw, []byte(`"balHash":`), []byte(`"blockAccessListHash":`), 1)
	}
	return sha256.Sum256(raw), nil
}

// The original durable creation and the packet re-recorded by dd3266dd91
// use these two codecs. Verify the recorded digest against the complete header
// in its producer's encoding before comparing every other provenance field.
func verifyHistoricalProvenance(header *types.Header, actual, recorded accounting.Provenance) error {
	legacy, err := provenanceHeaderDigestForCodec(header, provenanceHeaderGeth1173)
	if err != nil || actual.HeaderSHA256 != hex.EncodeToString(legacy[:]) {
		return ErrQualification
	}
	current, err := provenanceHeaderDigestForCodec(header, provenanceHeaderGeth1174)
	if err != nil {
		return err
	}
	switch recorded.HeaderSHA256 {
	case hex.EncodeToString(legacy[:]):
	case hex.EncodeToString(current[:]):
		actual.HeaderSHA256 = hex.EncodeToString(current[:])
	default:
		return fmt.Errorf("%w: unknown historical header provenance encoding", ErrQualification)
	}
	if actual != recorded {
		return fmt.Errorf("%w: historical provenance differs", ErrQualification)
	}
	return nil
}

func clone[T any](v T) (T, error) {
	var out T
	raw, err := json.Marshal(v)
	if err != nil || len(raw) > maxDocumentBytes {
		return out, ErrQualification
	}
	if err = json.Unmarshal(raw, &out); err != nil {
		return out, err
	}
	return out, nil
}
func (q *QualifiedReceipt) seal() ([32]byte, error) {
	if q == nil || q.issuer == nil || q.issuer.receipt != q || q.issuer.nonce == ([32]byte{}) {
		return [32]byte{}, ErrQualification
	}
	return digest(struct {
		Nonce      [32]byte
		Bundle     Bundle
		Sender     string
		Fills      []accounting.FillV1
		Events     []*decode.Event
		Envelopes  []*decode.DecodedEnvelope
		Provenance map[string]accounting.Provenance
		Selected   map[uint32]bool
		Omitted    []OmittedTrade
	}{q.issuer.nonce, q.bundle, q.sender, q.fills, q.events, q.envelopes, q.provenance, q.selected, q.omitted})
}
func (q *QualifiedReceipt) validate(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	h, err := q.seal()
	if err != nil || h != q.issuer.digest {
		return ErrQualification
	}
	return nil
}
func boundedBundle(b Bundle) error {
	if b.Receipt == nil || b.Transaction == nil || b.Header == nil || len(b.Header.Extra) > decode.MaxFieldBytes || len(b.Transaction.Data()) > maxDocumentBytes {
		return ErrQualification
	}
	used := 0
	receipts := append([]*types.Receipt{b.Receipt}, b.PrepayReceipts...)
	for _, r := range receipts {
		if r == nil {
			return ErrQualification
		}
		for _, l := range r.Logs {
			if l == nil || len(l.Topics) > 4 {
				return ErrQualification
			}
			used += 256 + len(l.Data) + 32*len(l.Topics)
			if used > maxBundleBytes {
				return ErrQualification
			}
		}
	}
	return nil
}
func coordinates(b Bundle) (string, error) {
	if err := boundedBundle(b); err != nil {
		return "", err
	}
	r, t, h := b.Receipt, b.Transaction, b.Header
	if r == nil || t == nil || h == nil || h.Number == nil || !h.Number.IsInt64() || h.Number.Sign() < 0 || h.Time == 0 || h.Time > math.MaxInt64/1000 || r.BlockNumber == nil || !r.BlockNumber.IsInt64() || r.Status != types.ReceiptStatusSuccessful || r.Type != t.Type() || r.TransactionIndex > math.MaxUint32 {
		return "", ErrQualification
	}
	if !validSignedChainID(t.ChainId()) || r.TxHash != t.Hash() || r.BlockHash != bundleBlockHash(b) || r.BlockNumber.Cmp(h.Number) != 0 {
		return "", ErrQualification
	}
	sender, err := types.Sender(types.LatestSignerForChainID(t.ChainId()), t)
	if err != nil || sender == (common.Address{}) {
		return "", ErrQualification
	}
	var prior uint
	for i, l := range r.Logs {
		if l == nil || l.Address == (common.Address{}) || l.Removed || l.BlockHash != r.BlockHash || l.TxHash != r.TxHash || l.BlockNumber != h.Number.Uint64() || l.TxIndex != r.TransactionIndex || l.Index > math.MaxUint32 || len(l.Topics) > 4 || (i > 0 && l.Index <= prior) {
			return "", ErrQualification
		}
		prior = l.Index
	}
	seen := map[common.Hash]bool{r.TxHash: true}
	for _, pre := range b.PrepayReceipts {
		if pre == nil || pre.Status != types.ReceiptStatusSuccessful || pre.TxHash == (common.Hash{}) || seen[pre.TxHash] || pre.BlockNumber == nil || !pre.BlockNumber.IsInt64() || pre.BlockNumber.Sign() < 0 || pre.BlockNumber.Cmp(h.Number) > 0 || pre.TransactionIndex > math.MaxUint32 {
			return "", ErrQualification
		}
		seen[pre.TxHash] = true
		if pre.BlockNumber.Cmp(h.Number) == 0 && (pre.BlockHash != bundleBlockHash(b) || pre.TransactionIndex >= r.TransactionIndex) {
			return "", ErrQualification
		}
		for _, l := range pre.Logs {
			if l == nil || l.Removed || l.BlockHash != pre.BlockHash || l.BlockNumber != pre.BlockNumber.Uint64() || l.TxHash != pre.TxHash || l.TxIndex != pre.TransactionIndex || l.Index > math.MaxUint32 || len(l.Topics) > 4 {
				return "", ErrQualification
			}
		}
	}
	return strings.ToLower(sender.Hex()), nil
}
func Qualify(ctx context.Context, r *decode.Registry, a Qualification, b Bundle) (*QualifiedReceipt, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if r == nil || a == nil {
		return nil, ErrQualification
	}
	if err := boundedBundle(b); err != nil {
		return nil, err
	}
	owned, err := clone(b)
	if err != nil {
		return nil, err
	}
	sender, err := coordinates(owned)
	if err != nil {
		return nil, err
	}
	authoritative, err := clone(owned)
	if err != nil {
		return nil, err
	}
	before, err := digest(authoritative)
	if err != nil {
		return nil, err
	}
	if err = a.ValidateReceipt(ctx, authoritative); err != nil {
		return nil, fmt.Errorf("%w: authority: %v", ErrQualification, err)
	}
	if owned.Transaction.ChainId().Cmp(big.NewInt(125)) != 0 {
		domain, ok := a.(signedDomainQualification)
		if !ok {
			return nil, ErrQualification
		}
		if err = domain.ValidateSignedDomain(ctx, authoritative); err != nil {
			return nil, fmt.Errorf("%w: signed domain: %v", ErrQualification, err)
		}
	}
	after, err := digest(authoritative)
	if err != nil || before != after {
		return nil, ErrQualification
	}
	q := &QualifiedReceipt{bundle: owned, sender: sender, fills: []accounting.FillV1{}, events: []*decode.Event{}, envelopes: []*decode.DecodedEnvelope{}, provenance: map[string]accounting.Provenance{}, selected: map[uint32]bool{}}
	decoded := make([]*decode.DecodedEnvelope, len(owned.Receipt.Logs))
	for i, l := range owned.Receipt.Logs {
		env, err := r.Decode(*l)
		if err != nil {
			return nil, fmt.Errorf("%w: decode log %d: %v", ErrQualification, l.Index, err)
		}
		decoded[i] = env
		if env.Status == valueDecoded && env.Event != nil {

			lIndexUint32, conversionErr := checked.Convert[uint32](l.Index)
			if conversionErr != nil {
				return nil, conversionErr
			}
			q.selected[lIndexUint32] = true

			if authority, ok := a.(provenanceQualification); ok {
				key := strings.ToLower(l.Address.Hex())
				if _, exists := q.provenance[key]; !exists {
					proof, err := authority.SourceProvenance(ctx, owned, l.Address)
					if err != nil {
						return nil, err
					}
					proof, err = clone(proof)
					if err != nil || proof.DeploymentID == "" || proof.ABIRevision != env.ABIRevision || proof.EmitterCodeEpoch == "" {
						return nil, ErrQualification
					}
					q.provenance[key] = proof
				}
			}
		}
	}
	receiptDigest, _ := digest(owned.Receipt)
	headerDigest, err := provenanceHeaderDigest(owned.Header)
	if err != nil {
		return nil, err
	}
	for i, env := range decoded {
		if env.Status != valueDecoded || env.Event == nil || env.Family == nil || !env.Family.EconomicFill {
			continue
		}
		if !qualifiedSwapFamily(env, owned.Receipt.Logs[i]) {
			return nil, fmt.Errorf("%w: Swap family at log %d: status=%s reason=%s role=%s", ErrQualification, owned.Receipt.Logs[i].Index, env.Status, env.FailureReason, env.EmitterRole)
		}
		l := owned.Receipt.Logs[i]
		if rpc, ok := a.(*RPCQualification); ok && len(l.Topics) > 1 && oldPools[common.BytesToAddress(l.Topics[1][:])] != (common.Address{}) {
			pool, err := swapPool(owned, env, l)
			if err == nil && rpc.oldPool(pool) {
				q.omitted = append(q.omitted, OmittedTrade{l.BlockNumber, l.TxHash, pool, l.Index})
				continue
			}
		}
		f, err := makeFill(ctx, a, owned, env, l, sender, receiptDigest, headerDigest)
		if err != nil {
			return nil, fmt.Errorf("%w: fill at log %d: %v", ErrQualification, l.Index, err)
		}
		if env.EmitterRole != valueEventEmitter {
			proof, ok := q.provenance[strings.ToLower(l.Address.Hex())]
			if !ok || proof.ABIRevision != env.ABIRevision || proof.EmitterCodeEpoch == "" {
				return nil, ErrQualification
			}
			f.Provenance.EmitterCodeEpoch = proof.EmitterCodeEpoch
		}
		if err = accounting.ValidateFillV1(f); err != nil {
			return nil, fmt.Errorf("%w: fill: %v", ErrQualification, err)
		}
		q.fills = append(q.fills, f)
	}
	var skip map[uint]bool
	if len(q.omitted) > 0 {
		skip = oldTradeLogs(decoded, q.omitted, a.(*RPCQualification).options.Manifest)
	}
	for _, env := range decoded {
		if env.Status != valueDecoded || env.Event == nil || skip[env.Raw.Order.Log] {
			continue
		}
		q.envelopes = append(q.envelopes, env)
		if env.Family != nil && (env.Family.Authority == "primary" || env.Family.Authority == valueNative) {
			q.events = append(q.events, env.Event)
		}
	}
	for i := range q.fills {
		q.fills[i].Attribution = attribute(owned, decoded, q.fills[i], sender, receiptDigest, q.fills...)
		if err = accounting.ValidateFillV1(q.fills[i]); err != nil {
			return nil, fmt.Errorf("%w: attributed fill: %v", ErrQualification, err)
		}
	}
	markets := make([]decode.ActorMarketBinding, 0, len(q.fills))
	byPool := map[common.Address]decode.ActorMarketBinding{}
	for _, fill := range q.fills {
		market := decode.ActorMarketBinding{Pool: common.HexToAddress(fill.PoolAddress), Token: common.HexToAddress(fill.Token.Address), Settlement: common.HexToAddress(fill.Settlement.Address)}
		if prior, exists := byPool[market.Pool]; exists {
			if prior != market {
				return nil, ErrQualification
			}
			continue
		}
		byPool[market.Pool] = market
		markets = append(markets, market)
	}
	var actorEnvelopes []*decode.DecodedEnvelope
	if owned.Transaction.ChainId().Cmp(big.NewInt(125)) == 0 {
		actorEnvelopes, err = r.DecodeTransactionReceipt(owned.Transaction, owned.Receipt, markets)
	} else {
		actorEnvelopes, err = tenantReceiptActors(ctx, a, owned, markets, decoded)
	}
	if err != nil || len(actorEnvelopes) != len(decoded) {
		return nil, fmt.Errorf("%w: actor receipt evidence: %v", ErrQualification, err)
	}
	for i, envelope := range actorEnvelopes {
		if envelope == nil || envelope.Raw.Identity != decoded[i].Raw.Identity || envelope.ABIRevision != decoded[i].ABIRevision || envelope.Status != decoded[i].Status {
			return nil, ErrQualification
		}
		decoded[i].Actors = envelope.Actors
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	q.issuer = &issuance{receipt: q}
	if _, err = rand.Read(q.issuer.nonce[:]); err != nil {
		return nil, err
	}
	q.issuer.digest, err = q.seal()
	if err != nil {
		return nil, err
	}
	return q, nil
}
func swapPool(b Bundle, env *decode.DecodedEnvelope, l *types.Log) (common.Address, error) {
	if !qualifiedSwapFamily(env, l) {
		return common.Address{}, ErrQualification
	}
	if env.Event.Args["timestamp"] != strconv.FormatUint(b.Header.Time, 10) || env.Event.Args["blockNumber"] != b.Header.Number.String() {
		return common.Address{}, fmt.Errorf("%w: Swap time/block differs from receipt header", ErrQualification)
	}
	poolID, ok := env.Event.Args["poolId"].(string)
	if !ok || len(poolID) != 66 || !strings.HasPrefix(poolID, "0x") {
		return common.Address{}, ErrQualification
	}
	poolBytes, err := hex.DecodeString(poolID[2:])
	if err != nil || !bytes.Equal(poolBytes[:12], make([]byte, 12)) {
		return common.Address{}, ErrQualification
	}
	pool := common.BytesToAddress(poolBytes[12:])
	if pool == (common.Address{}) || pool == l.Address {
		return common.Address{}, ErrQualification
	}
	return pool, nil
}
func makeFill(ctx context.Context, a Qualification, b Bundle, env *decode.DecodedEnvelope, l *types.Log, sender string, receiptHash, headerHash [32]byte) (accounting.FillV1, error) {
	var f accounting.FillV1
	pool, err := swapPool(b, env, l)
	if err != nil {
		return f, err
	}
	authorityBundle, err := clone(b)
	if err != nil {
		return f, err
	}
	lIndexUint322, conversionErr := checked.Convert[uint32](l.Index)
	if conversionErr != nil {
		return accounting.FillV1{}, conversionErr
	}
	var meta StablePoolMetadata
	var execution accounting.ExecutionPolicy
	// A cold epoch's decimals are established by the swap block. Only the
	// parent's decimal lookup needs that result, not its other reads.
	currentDone := make(chan struct{})
	metadata := func() error {
		defer close(currentDone)
		var err error
		meta, err = a.StableMetadata(ctx, pool, bundleBlockHash(b))
		if err != nil {
			return fmt.Errorf("%w: pool %s metadata: %v", ErrQualification, pool, err)
		}
		return nil
	}
	policy := func() error {
		var err error
		execution, err = a.ExecutionPolicy(context.WithValue(ctx, currentMetadataKey{}, currentDone), authorityBundle, lIndexUint322)
		if err != nil {
			return fmt.Errorf("%w: execution policy: %v", ErrQualification, err)
		}
		return nil
	}
	// Only the RPC authority guarantees concurrency-safe, block-pinned reads.
	if _, ok := a.(*RPCQualification); ok {
		err = parallelReads(metadata, policy)
	} else if err = metadata(); err == nil {
		err = policy()
	}
	if err != nil {
		return f, err
	}
	if meta.Pool != pool || meta.BlockHash != bundleBlockHash(b) || meta.Token == (common.Address{}) || meta.Settlement == (common.Address{}) || meta.Token == meta.Settlement || meta.SettlementDecimals != 6 || meta.ABIRevision != env.ABIRevision {
		return f, fmt.Errorf("%w: pool metadata binding: pool=%s block=%s token=%s settlement=%s decimals=%d ABI=%s, Swap ABI=%s", ErrQualification, meta.Pool, meta.BlockHash, meta.Token, meta.Settlement, meta.SettlementDecimals, meta.ABIRevision, env.ABIRevision)
	}
	isBuy, ok := env.Event.Args["isBuy"].(bool)
	if !ok {
		return f, ErrQualification
	}
	input, ok := env.Event.Args["amountIn"].(string)
	if !ok {
		return f, ErrQualification
	}
	output, ok := env.Event.Args["amountOut"].(string)
	if !ok {
		return f, ErrQualification
	}
	fee, ok := env.Event.Args["fee"].(string)
	if !ok {
		return f, ErrQualification
	}
	execution, err = clone(execution)
	if err != nil || accounting.ValidateExecutionPolicy(execution) != nil {
		return f, ErrQualification
	}
	lTxIndexUint64, conversionErr := checked.Convert[uint64](l.TxIndex)
	if conversionErr != nil {
		return accounting.FillV1{}, conversionErr
	}
	lIndexUint64, conversionErr := checked.Convert[uint64](l.Index)
	if conversionErr != nil {
		return accounting.FillV1{}, conversionErr
	}
	f = accounting.FillV1{Version: accounting.FillVersion, Position: accounting.SourcePosition{ChainID: "125", Height: b.Header.Number.String(), TransactionIndex: strconv.FormatUint(lTxIndexUint64, 10), LogIndex: strconv.FormatUint(lIndexUint64, 10), TransactionHash: strings.ToLower(l.TxHash.Hex()), BlockHash: strings.ToLower(l.BlockHash.Hex())}, ActualEmitter: strings.ToLower(l.Address.Hex()), PoolAddress: strings.ToLower(pool.Hex()), Token: accounting.Asset{Address: strings.ToLower(meta.Token.Hex()), Decimals: meta.TokenDecimals}, Settlement: accounting.Asset{Address: strings.ToLower(meta.Settlement.Hex()), Decimals: meta.SettlementDecimals}, PaidInputRaw: input, FeeRaw: fee, InputDerivationQuality: "receipt_incomplete", Attribution: accounting.Attribution{TransactionSender: sender, Quality: valueUnavailable, Evidence: []accounting.EvidenceRef{}}, Execution: execution, Provenance: accounting.Provenance{DeploymentID: meta.DeploymentID, ABIRevision: meta.ABIRevision, EmitterCodeEpoch: meta.EmitterCodeEpoch, PoolCodeEpoch: meta.PoolCodeEpoch, ReceiptSHA256: hex.EncodeToString(receiptHash[:]), HeaderSHA256: hex.EncodeToString(headerHash[:])}, BlockTimestampSeconds: strconv.FormatUint(b.Header.Time, 10)}
	if isBuy {
		f.Side = valueBuy
		f.TokenAmountRaw = output
		f.USDLAmountRaw = input
		f.FeeDisposition = "distributed_usdl"
	} else {
		f.Side = valueSell
		f.TokenAmountRaw = input
		f.USDLAmountRaw = output
		f.FeeDisposition = "retained_token_reserve"
	}
	noHook := execution.OpticalImplementation != nil && *execution.OpticalImplementation == strings.ToLower((common.Address{}).Hex())
	if execution.Quality != valueUnavailable && (noHook || hasNativeBuyEvidence(f)) {
		paid, pe := accounting.Uint(input)
		feeValue, fe := accounting.Uint(fee)
		if pe != nil || fe != nil || paid.Cmp(feeValue) < 0 {
			return accounting.FillV1{}, ErrQualification
		}
		priced := input
		net := new(big.Int).Sub(paid, feeValue).String()
		f.PricedInputRaw = &priced
		f.AMMInputAfterFeeRaw = &net
		f.InputDerivationQuality = "exact"
	}
	f.SourceFillID = accounting.SourceFillIdentity(f.Position, meta.DeploymentID)
	return f, nil
}
func attribute(b Bundle, decoded []*decode.DecodedEnvelope, f accounting.FillV1, sender string, receiptHash [32]byte, fills ...accounting.FillV1) accounting.Attribution {
	if len(b.Transaction.Data()) == 164 {
		return attributeRoutedSwap(b, decoded, f, sender, receiptHash, fills)
	}
	unavailable := f.Attribution
	data := b.Transaction.Data()
	to := b.Transaction.To()
	if to == nil || len(data) != 132 || b.Transaction.Value().Sign() != 0 {
		return unavailable
	}
	name, actor, inKey, outKey := "Buy", "buyer", "usdlIn", "tokensOut"
	sig := "buy(address,uint256,uint256,uint256)"
	inputAsset, outputAsset := common.HexToAddress(f.Settlement.Address), common.HexToAddress(f.Token.Address)
	input, output := f.USDLAmountRaw, f.TokenAmountRaw
	pool := common.HexToAddress(f.PoolAddress)
	settlementHolder := pool
	if common.HexToAddress(f.ActualEmitter) == decode.LaunchpadPrecompileAddress {
		settlementHolder = decode.LaunchpadModuleAddress
	}
	inputHolder, outputHolder := settlementHolder, pool
	if f.Side == valueSell {
		name, actor, inKey, outKey = "Sell", "seller", "tokensIn", "usdlOut"
		sig = "sell(address,uint256,uint256,uint256)"
		inputAsset, outputAsset = outputAsset, inputAsset
		input, output = f.TokenAmountRaw, f.USDLAmountRaw
		inputHolder, outputHolder = pool, settlementHolder
	}
	if !bytes.Equal(data[:4], crypto.Keccak256([]byte(sig))[:4]) || !bytes.Equal(data[4:16], make([]byte, 12)) || common.BytesToAddress(data[16:36]) != common.HexToAddress(f.PoolAddress) || new(big.Int).SetBytes(data[36:68]).String() != input {
		return unavailable
	}
	outputValue, err := accounting.Uint(output)
	if err != nil || new(big.Int).SetBytes(data[68:100]).Cmp(outputValue) > 0 || new(big.Int).SetBytes(data[100:132]).Cmp(new(big.Int).SetUint64(b.Header.Time)) < 0 {
		return unavailable
	}
	routes := 0
	primaryFills := 0
	matchingTrader := false
	for i, e := range decoded {
		if e.Status != valueDecoded || e.Event == nil {
			continue
		}
		if e.Family != nil && e.Family.EconomicFill {
			primaryFills++
			if strconv.FormatUint(uint64(b.Receipt.Logs[i].Index), 10) == f.Position.LogIndex && e.Event != nil && e.Event.Args["sender"] == sender {
				matchingTrader = true
			}
		}
		if e.Event != nil && e.EmitterRole == valueRouter && e.EventName == name && b.Receipt.Logs[i].Address == *to && e.Event.Args["pool"] == f.PoolAddress && e.Event.Args[actor] == sender && e.Event.Args[inKey] == input && e.Event.Args[outKey] == output {
			routes++
		}
	}
	if routes != 1 || primaryFills != 1 || !matchingTrader {
		return unavailable
	}
	fillIndex, _ := strconv.ParseUint(f.Position.LogIndex, 10, 32)
	match := func(asset, from, to common.Address, amount string) (uint, bool) {
		var index uint
		count := 0
		for _, l := range b.Receipt.Logs {
			if l.Address == asset && len(l.Topics) == 3 && l.Topics[0] == crypto.Keccak256Hash([]byte("Transfer(address,address,uint256)")) && len(l.Data) == 32 && bytes.Equal(l.Topics[1].Bytes()[:12], make([]byte, 12)) && bytes.Equal(l.Topics[2].Bytes()[:12], make([]byte, 12)) && common.BytesToAddress(l.Topics[1].Bytes()[12:]) == from && common.BytesToAddress(l.Topics[2].Bytes()[12:]) == to && new(big.Int).SetBytes(l.Data).String() == amount && uint64(l.Index) < fillIndex {
				count++
				index = l.Index
			}
		}
		return index, count == 1
	}
	payer := common.HexToAddress(sender)
	inIndex, inOK := match(inputAsset, payer, inputHolder, input)
	outIndex, outOK := match(outputAsset, outputHolder, payer, output)
	if !inOK || !outOK {
		return unavailable
	}
	inLog, outLog := strconv.FormatUint(uint64(inIndex), 10), strconv.FormatUint(uint64(outIndex), 10)
	txDigest := sha256.Sum256(data)
	rd := hex.EncodeToString(receiptHash[:])
	return accounting.Attribution{TransactionSender: sender, RouterCaller: &sender, Trader: &sender, Payer: &sender, Recipient: &sender, Quality: "qualified_calldata", Evidence: []accounting.EvidenceRef{{Kind: "router-calldata", ArtifactSHA256: hex.EncodeToString(txDigest[:]), ArtifactID: f.Position.TransactionHash}, {Kind: "input-transfer", ArtifactSHA256: rd, ArtifactID: f.Position.TransactionHash, LogIndex: &inLog}, {Kind: "output-transfer", ArtifactSHA256: rd, ArtifactID: f.Position.TransactionHash, LogIndex: &outLog}}}
}
func (q *QualifiedReceipt) Fills(ctx context.Context) ([]accounting.FillV1, error) {
	if err := q.validate(ctx); err != nil {
		return nil, err
	}
	return clone(q.fills)
}
func (q *QualifiedReceipt) Events(ctx context.Context) ([]*decode.Event, error) {
	if err := q.validate(ctx); err != nil {
		return nil, err
	}
	return clone(q.events)
}
func (q *QualifiedReceipt) QualifiedEvents(ctx context.Context) ([]*decode.DecodedEnvelope, error) {
	if err := q.validate(ctx); err != nil {
		return nil, err
	}
	return clone(q.envelopes)
}
func (q *QualifiedReceipt) SourceLogs(ctx context.Context) ([]types.Log, error) {
	if err := q.validate(ctx); err != nil {
		return nil, err
	}
	logs := make([]types.Log, len(q.bundle.Receipt.Logs))
	for i, l := range q.bundle.Receipt.Logs {
		logs[i] = *l
	}
	return clone(logs)
}
func (q *QualifiedReceipt) SourceProvenance(ctx context.Context, address common.Address) (accounting.Provenance, error) {
	if err := q.validate(ctx); err != nil {
		return accounting.Provenance{}, err
	}
	proof, ok := q.provenance[strings.ToLower(address.Hex())]
	if !ok {
		return accounting.Provenance{}, ErrQualification
	}
	return clone(proof)
}
func (q *QualifiedReceipt) SourceContext(ctx context.Context) (txHash, sender string, timestamp int64, err error) {
	if err = q.validate(ctx); err != nil {
		return
	}
	headerTimeInt64, conversionErr := checked.Convert[int64](q.bundle.Header.Time)
	if conversionErr != nil {
		return "", "", 0, conversionErr
	}
	return strings.ToLower(q.bundle.Transaction.Hash().Hex()), q.sender, headerTimeInt64, nil
}
func matches(raw store.RawRecord, l *types.Log) bool {
	if raw.TransactionHash != strings.ToLower(l.TxHash.Hex()) || raw.BlockHash != strings.ToLower(l.BlockHash.Hex()) || raw.Emitter != strings.ToLower(l.Address.Hex()) || raw.Height < 0 || uint64(raw.Height) != l.BlockNumber || uint(raw.TransactionIndex) != l.TxIndex || uint(raw.LogIndex) != l.Index || !bytes.Equal(raw.Data, l.Data) || len(raw.Topics) != len(l.Topics) {
		return false
	}
	for i, t := range l.Topics {
		if raw.Topics[i] != strings.ToLower(t.Hex()) {
			return false
		}
	}
	return true
}
func (q *QualifiedReceipt) ValidateBinding(ctx context.Context, b store.CanonicalBatch) error {
	if err := q.validate(ctx); err != nil {
		return err
	}
	if b.ChainID != 125 {
		return ErrBinding
	}
	found := false
	seen := map[uint32]bool{}
	for _, raw := range b.Records {
		if raw.TransactionHash != strings.ToLower(q.bundle.Transaction.Hash().Hex()) {
			continue
		}
		var matching *types.Log
		for _, l := range q.bundle.Receipt.Logs {
			rawLogIndexUint, conversionErr := checked.Convert[uint](raw.LogIndex)
			if conversionErr != nil {
				return conversionErr
			}
			if l.Index == rawLogIndexUint {
				matching = l
				break
			}
		}
		if matching == nil || !matches(raw, matching) || seen[raw.LogIndex] {
			return ErrBinding
		}
		seen[raw.LogIndex] = true
		found = true
	}
	if !found {
		return ErrBinding
	}
	for index := range q.selected {
		if !seen[index] {
			return ErrBinding
		}
	}
	blockFound := false
	for _, block := range b.Blocks {
		if block.Height == q.bundle.Header.Number.Int64() {
			if blockFound || block.Hash != strings.ToLower(bundleBlockHash(q.bundle).Hex()) || !block.FetchComplete || !block.RequiredDecodeComplete {
				return ErrBinding
			}
			blockFound = true
		}
	}
	if !blockFound {
		return ErrBinding
	}
	return nil
}
func ValidateBindings(ctx context.Context, b store.CanonicalBatch, receipts []*QualifiedReceipt) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if b.ChainID != 125 || len(b.Blocks) > 1 && (len(receipts) > 4096 || len(b.Records) > 65536) {
		return ErrBinding
	}
	byTx := map[string]*QualifiedReceipt{}
	for _, q := range receipts {
		if err := q.ValidateBinding(ctx, b); err != nil {
			return err
		}
		key := strings.ToLower(q.bundle.Transaction.Hash().Hex())
		if byTx[key] != nil {
			return ErrBinding
		}
		byTx[key] = q
	}
	seen := map[string]bool{}
	for _, raw := range b.Records {
		rawLogIndexUint64, conversionErr := checked.Convert[uint64](raw.LogIndex)
		if conversionErr != nil {
			return conversionErr
		}
		key := raw.TransactionHash + ":" + strconv.FormatUint(rawLogIndexUint64, 10)
		if byTx[raw.TransactionHash] == nil || seen[key] {
			return ErrBinding
		}
		seen[key] = true
	}
	counts := map[int64]int{}
	for _, raw := range b.Records {
		counts[raw.Height]++
	}
	blocks := map[int64]bool{}
	for _, block := range b.Blocks {
		if block.Height < 0 || blocks[block.Height] || !block.FetchComplete || !block.RequiredDecodeComplete || block.RawCount != counts[block.Height] {
			return ErrBinding
		}
		blocks[block.Height] = true
	}
	for height := range counts {
		if !blocks[height] {
			return ErrBinding
		}
	}
	return nil
}

// SignedChainID returns the transaction's admitted signing domain. Source block
// and accounting positions remain on the shared parent chain (125).
func (q *QualifiedReceipt) SignedChainID(ctx context.Context) (*big.Int, error) {
	if err := q.validate(ctx); err != nil {
		return nil, err
	}
	return new(big.Int).Set(q.bundle.Transaction.ChainId()), nil
}

func qualifiedSwapFamily(env *decode.DecodedEnvelope, log *types.Log) bool {
	if env == nil || log == nil || env.Status != valueDecoded || env.Event == nil || env.Family == nil || !env.Family.EconomicFill || env.Family.Authority != "primary" || env.EventName != "Swap" {
		return false
	}
	switch env.EmitterRole {
	case valueEventEmitter:
		return true
	case decode.LaunchpadPrecompileRole, valueSidioraPool:
		return log.Address == decode.LaunchpadPrecompileAddress
	default:
		return false
	}
}
