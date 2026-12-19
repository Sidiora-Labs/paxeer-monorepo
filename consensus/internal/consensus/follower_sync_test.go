package consensus

import (
	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/crypto"
	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/libs/utils"
	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
	"testing"
)

func TestFollowerSyncEligibility(t *testing.T) {
	ctx := t.Context()
	cs, _ := makeState(ctx, t, makeStateArgs{config: configSetup(t), validators: 1})
	cs.config.FollowerReducedSync = true
	if cs.reduceFollowerSync() {
		t.Fatal("active signer")
	}
	other := types.NewMockPV()
	cs.SetPrivValidator(ctx, utils.Some[types.PrivValidator](other))
	if !cs.reduceFollowerSync() {
		t.Fatal("non-member in validator mode")
	}
	cs.config.FollowerReducedSync = false
	if cs.reduceFollowerSync() {
		t.Fatal("disabled")
	}
	cs.config.FollowerReducedSync = true
	key, err := other.GetPubKey(ctx)
	if err != nil {
		t.Fatal(err)
	}
	next := cs.state.NextValidators
	cs.state.NextValidators = types.NewValidatorSet([]*types.Validator{types.NewValidator(key, 1)})
	if cs.reduceFollowerSync() {
		t.Fatal("incoming signer")
	}
	cs.state.LastValidators, cs.state.NextValidators = cs.state.NextValidators, next
	if cs.reduceFollowerSync() {
		t.Fatal("outgoing signer")
	}
	cs.state.LastValidators = nil
	cs.privValidatorPubKey = utils.None[crypto.PubKey]()
	if cs.reduceFollowerSync() {
		t.Fatal("unknown public key")
	}
	cs.SetPrivValidator(ctx, utils.None[types.PrivValidator]())
	if !cs.reduceFollowerSync() {
		t.Fatal("full node")
	}
}
