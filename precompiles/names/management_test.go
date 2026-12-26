package names

import (
	"math/big"
	"testing"

	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

func TestManagement(t *testing.T) {
	f := setup(t)
	for _, tier := range []uint8{0, 2, 6, 255} {
		f.fails(gov, "InvalidConfiguration", "setPrice(uint8,uint256)", tier, big.NewInt(1))
	}
	for _, addr := range []Address{{}, Contract} {
		for _, sig := range []string{"setEmergencyCouncil(address)", "setTreasury(address)", "proposeGovernance(address)"} {
			f.fails(gov, "InvalidConfiguration", sig, addr)
		}
	}
	for _, addr := range []Address{{}, alice} {
		f.fails(gov, "InvalidConfiguration", "setResolvers(address,address)", addr, Contract)
		f.fails(gov, "InvalidConfiguration", "setResolvers(address,address)", Contract, addr)
		f.fails(gov, "InvalidConfiguration", "setRegistrarController(address)", addr)
	}
	for range 2 {
		i := len(f.db.Logs())
		f.ok(gov, "setResolvers(address,address)", Contract, Contract)
		f.ok(gov, "setRegistrarController(address)", Contract)
		f.eventsSince(i, "ResolversSet(address,address)", "RegistrarControllerSet(address)")
	}
	f.fails(gov, "InvalidConfiguration", "setCommitmentAges(uint256,uint256)", big.NewInt(0), big.NewInt(2))
	f.fails(gov, "InvalidConfiguration", "setCommitmentAges(uint256,uint256)", big.NewInt(2), big.NewInt(2))
	f.fails(gov, "InvalidConfiguration", "setMinRegistrationDuration(uint256)", big.NewInt(0))
	f.fails(gov, "InvalidConfiguration", "setMaxRegistrationDuration(uint256)", big.NewInt(0))
	f.fails(gov, "InvalidConfiguration", "setMaxRegistrationDuration(uint256)", big.NewInt(1))
	f.fails(gov, "InvalidConfiguration", "setMinRegistrationDuration(uint256)", big.NewInt(1826*86400+1))
	f.ok(gov, "setMaxRegistrationDuration(uint256)", big.NewInt(year))
	f.ok(gov, "setMinRegistrationDuration(uint256)", big.NewInt(year))
	f.fails(gov, "InvalidRecipient", "addController(address)", Address{})
	for _, sig := range []string{"addController(address)", "removeController(address)"} {
		f.fails(gov, "InvalidConfiguration", sig, Contract)
		require.True(t, f.ok(bob, "controllers(address)", Contract)[0].(bool))
	}
	f.ok(gov, "addController(address)", bob)
	f.ok(bob, registerID, id, alice, big.NewInt(year))
	f.ok(gov, "removeController(address)", bob)
	f.fails(bob, "ControllerOnly", renewID, id, big.NewInt(year))
}
func TestPauseAndRotation(t *testing.T) {
	f := setup(t)
	end := f.mint()
	f.fill(site)
	f.ok(gov, "setEmergencyCouncil(address)", carol)
	f.ok(carol, "pause()")
	f.fails(carol, "GovernanceOnly", "unpause()")
	f.ok(gov, "setReserved(bytes32,bool)", word(4), true)
	f.ok(gov, "proposeGovernance(address)", bob)
	f.ok(gov, "proposeGovernance(address)", gov)
	f.fails(bob, "GovernanceOnly", "acceptGovernance()")
	f.ok(gov, "proposeGovernance(address)", bob)
	require.Equal(t, bob, f.ok(alice, "pendingGovernance()").addr(0))
	f.ok(bob, "acceptGovernance()")
	require.Equal(t, bob, f.ok(alice, "governance()").addr(0))
	require.Equal(t, Address{}, f.ok(alice, "pendingGovernance()").addr(0))
	f.fails(gov, "GovernanceOnly", "setReserved(bytes32,bool)", word(4), false)
	f.fails(gov, "GovernanceOnly", "pause()")
	f.evm.Context.Time = end + Defaults().Grace + 1
	i := len(f.db.Logs())
	f.ok(carol, "freeze(bytes32)", site)
	f.eventsSince(i, "ContenthashChanged(bytes32,bytes)", "Frozen(bytes32)")
	require.Zero(t, f.db.GetState(Contract, DigestSlot(site)))
	f.fails(carol, "GovernanceOnly", "unfreeze(bytes32)", site)
	f.ok(bob, "unpause()")
	f.mint()
	f.fails(alice, "NodeFrozen", setText, site, "k", "v")
	f.fails(alice, "NodeFrozen", setHash, site, content)
	f.ok(alice, setName, site, "ok")
	f.ok(bob, "unfreeze(bytes32)", site)
	f.ok(alice, setHash, site, content)
}

// Exercise every published selector with a successful call. A missing handler
// for a void method must also fail this test.
func TestAllMethods(t *testing.T) {
	for _, spec := range methods {
		t.Run(spec.signature, func(t *testing.T) {
			f := setup(t)
			f.mint()
			m := methodFor(spec.signature)
			caller := alice
			if m.mode == admin {
				caller = gov
			}
			if m.access == onlyController {
				caller = Contract
			}
			a := m.decode(zeroInput(m)[4:])
			for i, raw := range a {
				switch raw.(type) {
				case [32]byte:
					a[i] = site
				case Address:
					a[i] = bob
				case uint8:
					a[i] = uint8(3)
				case *big.Int:
					a[i] = id
				case string:
					a[i] = "example"
				}
			}
			switch m.RawName {
			case "register":
				if m.role == registrar {
					a = args{big.NewInt(11), bob, big.NewInt(year)}
				} else {
					r := request("example", alice)
					f.commit(alice, r)
					f.evm.Context.Time += 60
					a = args{r}
				}
			case "makeCommitment":
				a = args{request("example", alice)}
			case "renew":
				a[1] = big.NewInt(year)
				if m.role == controller {
					r := request("example", alice)
					f.commit(alice, r)
					f.evm.Context.Time += 60
					f.ok(alice, registerSig, r)
				}
			case "rentPrice":
				a[1] = big.NewInt(year)
			case "transferFrom", "safeTransferFrom":
				a[0] = alice
			case "setNameForAddr":
				a[0] = alice
				a[2] = Contract
			case "setResolvers":
				a = args{Contract, Contract}
			case "setRegistrarController":
				a = args{Contract}
			case "setCommitmentAges":
				a = args{big.NewInt(1), big.NewInt(2)}
			case "setMaxRegistrationDuration":
				a[0] = big.NewInt(year)
			case "acceptGovernance":
				caller = bob
				f.ok(gov, "proposeGovernance(address)", bob)
			}
			before := len(f.db.Logs())
			if m.mode != read {
				f.gasChecks(caller, new(big.Int), input(m.Sig, a...))
			}
			out, _, err := f.evm.Call(caller, Contract, input(m.Sig, a...), gasLimit, new(uint256.Int))
			require.NoError(t, err, "%x", out)
			_, err = m.Outputs.Unpack(out)
			require.NoError(t, err)
			if m.mode != read && m.mode != batch && m.RawName != "commit" {
				require.Greater(t, len(f.db.Logs()), before)
			}
		})
	}
}
