package receipt

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"os"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
)

var knownPool = common.HexToAddress("0xb30172d04acc3be49c5671a912ab84cbffbb8c78")
var knownToken = common.HexToAddress("0x81602dcc84bd6987d9e68e5b445e28a67584d6ba")

func poolBlocks(t *testing.T) (*RPCQualification, []pinnedHeight) {
	t.Helper()
	a, closeClient := receiptReplayOpen(t, context.Background(), receiptReplayInputsFromProducer(t))
	t.Cleanup(closeClient)
	for role, address := range map[string]common.Address{valueSidioraPool: knownPool, valueSidioraERC20: knownToken} {
		e, err := a.discoveryEpoch(a.options, address, role, decode.Order{Block: a.options.Manifest.ActivationHeight})
		if err != nil {
			t.Fatal(err)
		}
		a.options.Epochs = append(a.options.Epochs, e)
	}
	var deployments []decode.Deployment
	for _, e := range a.options.Epochs {
		deployments = append(deployments, e.Deployment)
	}
	var err error
	a.registry, err = decode.NewRegistry(a.options.CatalogJSON, deployments)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile("testdata/old_pool_blocks.json")
	if err != nil {
		t.Fatal(err)
	}
	var data []struct {
		Block    json.RawMessage
		Receipts types.Receipts
	}
	if err = json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	var blocks []pinnedHeight
	for _, d := range data {
		b, err := a.parseBlock(d.Block)
		if err != nil {
			t.Fatal(err)
		}
		blocks = append(blocks, pinnedHeight{header: b.Header, block: b, receipts: d.Receipts})
	}
	return a, blocks
}

// Supply the pinned node reads absent from the block capture. Only the
// known market has cached metadata. Every other pool goes through epoch.
func replayPoolBlock(t *testing.T, a *RPCQualification, p pinnedHeight) ([]*QualifiedReceipt, error) {
	t.Helper()
	h, hash := p.header.Number.Uint64(), p.block.Hash
	a.reads.storeBlock(hash, cachedBlock{p.block, p.receipts})
	plan := &liveReads{authority: a, hint: SwapHint{Block: hash, Height: h, Parent: p.header.ParentHash}, pool: knownPool}
	plan.headers.Store(hash, p.header)
	for _, r := range p.receipts {
		plan.verified.Store(r.TxHash, r)
	}
	for _, e := range a.options.Epochs {
		key, err := json.Marshal(struct {
			Epoch    RPCCodeEpoch
			Block    common.Hash
			Manifest string
			Masked   []CodeRange
		}{e, hash, a.manifestHash, a.immutableRanges(e)})
		if err != nil {
			t.Fatal(err)
		}
		a.reads.storeCode(string(key), "fixture")
		if e.Deployment.Address == decode.LaunchpadPrecompileAddress {
			plan.metadata = func() (StablePoolMetadata, error) {
				return StablePoolMetadata{Pool: knownPool, Token: knownToken, Settlement: common.HexToAddress(a.options.Manifest.Roles[valueUSDL].Address), TokenDecimals: 6, SettlementDecimals: 6, DeploymentID: "fixture", ABIRevision: e.Deployment.ABIRevision, EmitterCodeEpoch: "fixture", PoolCodeEpoch: "fixture", BlockHash: hash}, nil
			}
		}
	}
	b, authority, err := a.sourceBlocksPinned(context.Background(), h, h, []pinnedHeight{p})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("height=%d transactions=%d raw=%d", h, len(p.receipts), len(b.Records))
	return authority.issueBatch(context.WithValue(context.Background(), liveReadKey{}, plan), b)
}

func TestOldPoolBlocks(t *testing.T) {
	a, blocks := poolBlocks(t)
	if len(blocks) != 9 {
		t.Fatal(len(blocks))
	}
	// Digests of the complete fill arrays produced by 73d1f13f3930.
	baseline := map[uint64]string{
		57876602: "76b4fef1609d7ae0ab194f42504dab58600c70dca8fa4d56570bb42c601099e0",
		57876931: "9b1a14f5777fe49cffa2963921fd9098a0d43e8b68a3184d55b9aa7894a99f53",
		57880430: "e0b0ccd761c76a172a1a89ba9dfa863bcea5d37355780bf2df5fad9fac758e3d",
	}
	for _, p := range blocks {
		t.Run(p.header.Number.String(), func(t *testing.T) {
			qs, err := replayPoolBlock(t, a, p)
			if err != nil {
				t.Fatal(err)
			}
			if len(qs) != 1 {
				t.Fatalf("qualified receipts=%d", len(qs))
			}
			q := qs[0]
			fills, err := q.Fills(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			sum, err := digest(fills)
			if err != nil {
				t.Fatal(err)
			}
			omitted := q.OmittedTrades()
			t.Logf("fills=%d sha256=%x events=%d omitted=%d", len(fills), sum, len(q.events), len(omitted))
			if want, known := baseline[p.header.Number.Uint64()]; known {
				if len(fills) != 1 || fmt.Sprintf("%x", sum) != want || len(omitted) != 0 {
					t.Fatal("known fill changed")
				}
				return
			}
			logs, err := q.SourceLogs(t.Context())
			if err != nil || len(logs) != 5 || len(q.selected) != 4 || len(q.events) != 0 || len(q.envelopes) != 0 || len(fills) != 0 {
				t.Fatalf("old trade projection or missing evidence: %v", err)
			}
			l := logs[2]
			if len(omitted) != 1 || omitted[0] != (OmittedTrade{l.BlockNumber, l.TxHash, common.BytesToAddress(l.Topics[1][:]), l.Index}) {
				t.Fatal(omitted)
			}
		})
	}
}

func TestOldPoolBoundary(t *testing.T) {
	a, blocks := poolBlocks(t)
	p := blocks[0]
	l := p.receipts[0].Logs[2]
	original := l.Topics[1]
	other := common.HexToAddress("0x1234")
	l.Topics[1] = common.BytesToHash(other.Bytes())
	_, err := replayPoolBlock(t, a, p)
	want := fmt.Sprintf("%s: transaction %s: %s: fill at log 2: %s: pool %s metadata: %s: role=unknown kind=unknown address=%s cause=coverage", ErrQualification, l.TxHash, ErrQualification, ErrQualification, other, ErrQualification, strings.ToLower(other.Hex()))
	if err == nil || err.Error() != want {
		t.Fatalf("unlisted pool: %v", err)
	}
	t.Log(err)
	l.Topics[1] = original
	l.Topics[1][0] = 1
	if _, err = replayPoolBlock(t, a, p); err == nil {
		t.Fatal("noncanonical word accepted")
	}
	l.Topics[1] = original
	pool := common.BytesToAddress(original[:])
	if !a.oldPool(pool) {
		t.Fatal("listed pool missed")
	}
	a.options.Epochs = append(a.options.Epochs, RPCCodeEpoch{Deployment: decode.Deployment{Address: pool, Role: valueSidioraPool, From: decode.Order{Block: l.BlockNumber + 1}}})
	if _, err = replayPoolBlock(t, a, p); err == nil || !strings.Contains(err.Error(), "role=SidioraPool") {
		t.Fatalf("existing epoch bypassed: %v", err)
	}
}

func TestOldPoolManifest(t *testing.T) {
	if fmt.Sprintf("%x", sha256.Sum256([]byte(oldPoolManifest))) != "1df0aae4bc2aa65936574fca3bb6020e42afec8eeba840a7429817f092855d02" {
		t.Fatal("registry snapshot changed")
	}
	m := deployment.Current()
	a := &RPCQualification{options: RPCOptions{Manifest: m}}
	for pool := range oldPools {
		if !a.oldPool(pool) {
			t.Fatal(pool)
		}
		a.options.Manifest.ChainID = 126
		if a.oldPool(pool) {
			t.Fatal("other chain")
		}
		a.options.Manifest.ChainID = 125
		a.privateFixture = true
		if a.oldPool(pool) {
			t.Fatal("private fixture")
		}
		a.privateFixture = false
	}
	a.options.Manifest.Roles["PoolRegistry"] = deployment.Role{}
	for pool := range oldPools {
		if a.oldPool(pool) {
			t.Fatal("foreign registry")
		}
	}
}

func TestOldPoolMixedReceipt(t *testing.T) {
	a, blocks := poolBlocks(t)
	p := blocks[6]
	r := p.receipts[0]
	// Append the captured sell to the known buy using the latter's coordinates.
	for i, l := range blocks[0].receipts[0].Logs {
		l.Index = uint(len(r.Logs))
		l.TxHash, l.BlockHash, l.BlockNumber = r.TxHash, r.BlockHash, r.BlockNumber.Uint64()
		if i == 2 || i == 4 {
			copy(l.Data[160:], r.Logs[4].Data[160:])
		}
		r.Logs = append(r.Logs, l)
	}
	qs, err := replayPoolBlock(t, a, p)
	if err != nil {
		t.Fatal(err)
	}
	q := qs[0]
	fills, err := q.Fills(t.Context())
	if err != nil || len(fills) != 1 || fills[0].PoolAddress != strings.ToLower(knownPool.Hex()) || fills[0].Position.LogIndex != "4" || len(q.OmittedTrades()) != 1 {
		t.Fatalf("mixed fills %v %v", fills, err)
	}
	if len(q.envelopes) != 7 || len(q.events) != 6 || len(q.selected) != 11 {
		t.Fatal("mixed projection counts", len(q.envelopes), len(q.events), len(q.selected))
	}
	for i, e := range q.envelopes {
		if e.Raw.Order.Log != uint(i) {
			t.Fatal("lost known log", i)
		}
	}
	t.Logf("known fill=%s log=%s omitted=%v", fills[0].PoolAddress, fills[0].Position.LogIndex, q.OmittedTrades())
}
