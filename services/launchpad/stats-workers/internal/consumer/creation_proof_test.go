package consumer

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/projectionstats"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
)

func TestCommittedCreationEvidence(t *testing.T) {
	p := accounting.Provenance{DeploymentID: "local", ABIRevision: "v1", EmitterCodeEpoch: "factory", ReceiptSHA256: strings.Repeat("1", 64), HeaderSHA256: strings.Repeat("2", 64)}
	position := accounting.SourcePosition{Height: "7", BlockHash: "block", TransactionHash: "tx"}
	fill := accounting.FillV1{Position: position, Provenance: p, Token: accounting.Asset{Address: "token"}, PoolAddress: "pool"}

	payload, _ := json.Marshal(map[string]any{"provenance": p, "position": position, "token": "token", "pool": "pool", "factory": "factory"})
	got, err := creationProof(payload, position, fill, "factory")
	if err != nil || got != p {
		t.Fatalf("committed: %v %v", got, err)
	}
	empty := []byte("{}")
	if got, err = creationProof(empty, position, fill, "factory"); err != nil || got != (accounting.Provenance{}) {
		t.Fatal("legacy proof did not require history")
	}
	for _, change := range []func(*accounting.FillV1){
		func(f *accounting.FillV1) { f.PoolAddress = "other" },
		func(f *accounting.FillV1) { f.Token.Address = "other" },
		func(f *accounting.FillV1) { f.Position.BlockHash = "other" },
		func(f *accounting.FillV1) { f.Provenance.ReceiptSHA256 = strings.Repeat("3", 64) },
		func(f *accounting.FillV1) { f.Provenance.HeaderSHA256 = strings.Repeat("4", 64) },
	} {
		changed := fill
		change(&changed)
		if _, err = creationProof(payload, position, changed, "factory"); err != projectionstats.ErrIntegrity {
			t.Fatal("accepted inconsistent evidence")
		}
	}
}
