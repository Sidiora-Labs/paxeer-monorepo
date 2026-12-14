package receipt

import (
	"context"
	"encoding/json"
	"math/big"
	"os"
	"strconv"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

// Substitute only the node's pinned receipt and metadata reads. Keep the
// production registry, execution policy, attribution and FillV1 validation.
type buyFixtureAuthority struct {
	rpc  *RPCQualification
	meta StablePoolMetadata
}

func (a buyFixtureAuthority) ValidateReceipt(context.Context, Bundle) error { return nil }
func (a buyFixtureAuthority) StableMetadata(context.Context, common.Address, common.Hash) (StablePoolMetadata, error) {
	return a.meta, nil
}
func (a buyFixtureAuthority) SourceProvenance(_ context.Context, b Bundle, addr common.Address) (accounting.Provenance, error) {
	for _, l := range b.Receipt.Logs {
		if l.Address == addr {
			env, err := a.rpc.Registry().Decode(*l)
			if err != nil {
				return accounting.Provenance{}, err
			}
			return accounting.Provenance{DeploymentID: "fixture", ABIRevision: env.ABIRevision, EmitterCodeEpoch: "fixture"}, nil
		}
	}
	return accounting.Provenance{}, ErrQualification
}
func (a buyFixtureAuthority) ExecutionPolicy(ctx context.Context, b Bundle, index uint32) (accounting.ExecutionPolicy, error) {
	return a.rpc.validatedExecutionPolicy(ctx, b, index)
}

func nativeBuyFixture(t *testing.T, second bool, index uint) Bundle {
	t.Helper()
	raw, err := os.ReadFile("testdata/native_buy_52487849.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		BlockNumber, GasUsed uint64
		Transaction          struct {
			To    common.Address
			Input hexutil.Bytes
		}
		Logs []struct {
			Address common.Address
			Topics  []common.Hash
			Data    hexutil.Bytes
		}
	}
	if err = json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	key, err := crypto.GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	trader := common.BytesToHash(crypto.PubkeyToAddress(key.PublicKey).Bytes())
	data := fixture.Transaction.Input
	if second {
		put := func(raw []byte, i int, n int64) { big.NewInt(n).FillBytes(raw[32*i : 32*(i+1)]) }
		put(data[4:], 1, 20000000)
		for _, pair := range [][2]int{{0, 0}, {4, 1}, {5, 0}, {6, 2}} {
			put(fixture.Logs[pair[0]].Data, pair[1], 20000000)
		}
		for _, pair := range [][2]int{{1, 0}, {4, 2}, {5, 1}, {6, 3}} {
			put(fixture.Logs[pair[0]].Data, pair[1], 1600000000000)
		}
		put(fixture.Logs[2].Data, 0, 9600)
		put(fixture.Logs[3].Data, 0, 96000)
		put(fixture.Logs[3].Data, 1, 9600)
		put(fixture.Logs[3].Data, 2, 86400)
		put(fixture.Logs[4].Data, 3, 96000)
	}
	tx, err := types.SignNewTx(key, types.LatestSignerForChainID(big.NewInt(125)), &types.LegacyTx{To: &fixture.Transaction.To, Gas: 300000, Data: data})
	if err != nil {
		t.Fatal(err)
	}
	h := &types.Header{Number: new(big.Int).SetUint64(fixture.BlockNumber), Time: 0x6b20124d, Difficulty: big.NewInt(0), ParentHash: common.HexToHash("0x1234")}
	r := &types.Receipt{BlockHash: h.Hash(), BlockNumber: h.Number, TxHash: tx.Hash(), TransactionIndex: index, GasUsed: fixture.GasUsed, CumulativeGasUsed: fixture.GasUsed, Status: 1}
	for i, l := range fixture.Logs {
		for j, topic := range l.Topics {
			if topic == common.HexToHash("0xa11ce") {
				l.Topics[j] = trader
			}
		}
		r.Logs = append(r.Logs, &types.Log{Address: l.Address, Topics: l.Topics, Data: l.Data, Index: uint(i), BlockHash: r.BlockHash, BlockNumber: fixture.BlockNumber, TxHash: tx.Hash(), TxIndex: index})
	}
	return Bundle{Header: h, Transaction: tx, Receipt: r}
}

func TestNativeBuyReceiptPricing(t *testing.T) {
	ctx := context.Background()
	rpc, closeClient := receiptReplayOpen(t, ctx, receiptReplayInputsFromProducer(t))
	defer closeClient()
	for _, tc := range []struct {
		name   string
		index  uint
		net    string
		mutate func(*types.Receipt)
	}{
		{"five", 0, "4971000", nil},
		{"twenty", 0, "19904000", nil},
		{"later", 7, "4971000", nil},
		{"wrong total", 0, "", func(r *types.Receipt) { r.Logs[3].Data[31]++ }},
		{"wrong input", 0, "", func(r *types.Receipt) { r.Logs[0].Data[31]++ }},
		{"wrong pool", 0, "", func(r *types.Receipt) { r.Logs[3].Topics[1][31]++ }},
		{"wrong accumulator", 0, "", func(r *types.Receipt) { r.Logs[3].Address[19]++ }},
		{"missing fee", 0, "", func(r *types.Receipt) { r.Logs = append(r.Logs[:3], r.Logs[4:]...) }},
		{"missing input", 0, "", func(r *types.Receipt) { r.Logs = r.Logs[1:] }},
		{"two fills", 0, "", func(r *types.Receipt) { l := *r.Logs[4]; l.Index = 7; r.Logs = append(r.Logs, &l) }},
		{"duplicate fee", 0, "", func(r *types.Receipt) { l := *r.Logs[3]; l.Index = 7; r.Logs = append(r.Logs, &l) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b := nativeBuyFixture(t, tc.name == "twenty", tc.index)
			logs := b.Receipt.Logs
			env, err := rpc.Registry().Decode(*logs[4])
			if err != nil {
				t.Fatal(err)
			}
			meta := StablePoolMetadata{Pool: common.BytesToAddress(logs[4].Topics[1].Bytes()), Settlement: logs[0].Address, Token: logs[1].Address, TokenDecimals: 6, SettlementDecimals: 6, DeploymentID: "fixture", ABIRevision: env.ABIRevision, EmitterCodeEpoch: "fixture", PoolCodeEpoch: "fixture", BlockHash: b.Header.Hash()}
			if tc.mutate != nil {
				tc.mutate(b.Receipt)
			}
			plan := &liveReads{authority: rpc, pool: meta.Pool, hint: SwapHint{Height: b.Header.Number.Uint64(), Parent: b.Header.ParentHash}, policy: func() (feeInputs, error) {
				if tc.net != "" {
					t.Fatal("receipt proof consulted parent configuration")
				}
				return feeInputs{values: map[string]string{"feeDecayRate()": "500", "volatilityWeight()": "100", "concentrationWeight()": "0"}}, nil
			}}
			q, err := Qualify(context.WithValue(ctx, liveReadKey{}, plan), rpc.Registry(), buyFixtureAuthority{rpc, meta}, b)
			if err != nil {
				t.Fatal(err)
			}
			fills, err := q.Fills(ctx)
			want := 1
			if tc.name == "two fills" {
				want = 2
			}
			if err != nil || len(fills) != want {
				t.Fatalf("got %d fills: %v", len(fills), err)
			}
			for _, f := range fills {
				if tc.net == "" {
					if f.InputDerivationQuality != "receipt_incomplete" || f.PricedInputRaw != nil || f.AMMInputAfterFeeRaw != nil || f.Execution.Quality != "unavailable" {
						t.Fatalf("unproven input: %+v", f)
					}
					continue
				}
				if f.Attribution.Trader == nil || f.InputDerivationQuality != "exact" || f.PricedInputRaw == nil || *f.PricedInputRaw != f.PaidInputRaw || f.AMMInputAfterFeeRaw == nil || *f.AMMInputAfterFeeRaw != tc.net || f.Execution.FeeBPS != nil || len(f.Execution.Evidence) != 3 {
					t.Fatalf("incorrect fill: %+v", f)
				}
				for i, n := range []int{4, 0, 3} {
					ref := f.Execution.Evidence[i]
					if ref.LogIndex == nil || *ref.LogIndex != strconv.Itoa(n) || ref.ArtifactSHA256 != f.Provenance.ReceiptSHA256 || ref.ArtifactID != f.Position.TransactionHash {
						t.Fatal(ref)
					}
				}
				t.Logf("paid %s fee %s net %s", f.PaidInputRaw, f.FeeRaw, *f.AMMInputAfterFeeRaw)
			}
		})
	}
}
