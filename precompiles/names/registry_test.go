package names

import (
	"math/big"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

const (
	registerID  = "register(uint256,address,uint256)"
	renewID     = "renew(uint256,uint256)"
	move        = "transferFrom(address,address,uint256)"
	safe        = "safeTransferFrom(address,address,uint256)"
	reclaim     = "reclaim(uint256,address)"
	sub         = "setSubnodeOwner(bytes32,bytes32,address)"
	subRecord   = "setSubnodeRecord(bytes32,bytes32,address,address,uint64)"
	setOwner    = "setOwner(bytes32,address)"
	setResolver = "setResolver(bytes32,address)"
	setTTL      = "setTTL(bytes32,uint64)"
	setAddr     = "setAddr(bytes32,address)"
	setName     = "setName(bytes32,string)"
	setText     = "setText(bytes32,string,string)"
	setHash     = "setContenthash(bytes32,bytes)"
	multi       = "multicall(bytes[])"
	reverseName = "setName(string)"
	reverseAddr = "setNameForAddr(address,address,address,string)"
	year        = 365 * 86400
)

var id = big.NewInt(3100)
var site = Child(PaxNode, vToHash(id))
var digest = word(1337)
var content = append([]byte("pax1"), digest[:]...)

func (f *fixture) mint() uint64 {
	f.t.Helper()
	return f.ok(Contract, registerID, id, alice, big.NewInt(year)).num(0).Uint64()
}
func (f *fixture) raw(tag string, keys ...Hash) Hash {
	return f.db.GetState(Contract, Slot(tag, keys...))
}
func (f *fixture) eventsSince(i int, sigs ...string) {
	f.t.Helper()
	logs := f.db.Logs()[i:]
	require.Len(f.t, logs, len(sigs))
	for j, sig := range sigs {
		require.Equal(f.t, crypto.Keccak256Hash([]byte(sig)), logs[j].Topics[0], sig)
	}
}
func (f *fixture) fill(n Hash) {
	f.t.Helper()
	f.ok(alice, setAddr, n, alice)
	f.ok(alice, setName, n, "old")
	f.ok(alice, setText, n, "key", "old")
	f.ok(alice, setHash, n, content)
	f.ok(alice, setResolver, n, bob)
	f.ok(alice, setTTL, n, uint64(4))
}
func (f *fixture) empty(n Hash, owner, res Address, d Hash) {
	f.t.Helper()
	require.Equal(f.t, owner, f.ok(bob, "owner(bytes32)", n).addr(0))
	require.Equal(f.t, res, f.ok(bob, "resolver(bytes32)", n).addr(0))
	require.Equal(f.t, uint64(0), f.ok(bob, "ttl(bytes32)", n)[0])
	require.Equal(f.t, Address{}, f.ok(bob, "addr(bytes32)", n).addr(0))
	require.Empty(f.t, f.ok(bob, "name(bytes32)", n).str(0))
	require.Empty(f.t, f.ok(bob, "text(bytes32,string)", n, "key").str(0))
	require.Empty(f.t, f.ok(bob, "contenthash(bytes32)", n)[0])
	require.Equal(f.t, d, f.db.GetState(Contract, DigestSlot(n)))
}
func TestClearing(t *testing.T) {
	for _, sig := range []string{move, safe, reclaim, setOwner} {
		t.Run(sig, func(t *testing.T) {
			f := setup(t)
			f.mint()
			f.fill(site)
			i := len(f.db.Logs())
			events := []string{"AddrChanged(bytes32,address)", "ContenthashChanged(bytes32,bytes)", "NewResolver(bytes32,address)", "NewTTL(bytes32,uint64)"}
			switch sig {
			case setOwner:
				f.ok(alice, sig, site, bob)
				events = append(events, "Transfer(bytes32,address)")
			case reclaim:
				f.ok(alice, sig, id, bob)
				events = append(events, "NewOwner(bytes32,bytes32,address)")
			default:
				f.ok(alice, sig, alice, bob, id)
				events = append(events, "NewOwner(bytes32,bytes32,address)", "Transfer(address,address,uint256)")
				require.Equal(t, int64(0), f.ok(alice, "balanceOf(address)", alice).num(0).Int64())
				require.Equal(t, int64(1), f.ok(alice, "balanceOf(address)", bob).num(0).Int64())
			}
			f.eventsSince(i, events...)
			f.empty(site, bob, Contract, Hash{})
			require.Equal(t, word(2), f.raw("node.version", site))
		})
	}
	f := setup(t)
	f.mint()
	f.fill(site)
	f.ok(alice, move, alice, alice, id)
	f.ok(alice, reclaim, id, alice)
	f.ok(alice, setOwner, site, alice)
	require.Equal(t, word(1), f.raw("node.version", site))
	require.Equal(t, content, f.ok(alice, "contenthash(bytes32)", site)[0])
	f.ok(alice, setOwner, site, bob)
	f.ok(bob, setHash, site, content)
	f.ok(alice, move, alice, alice, id)
	f.empty(site, alice, Contract, Hash{})
	f.ok(alice, "setRecord(bytes32,address,address,uint64)", site, Address{}, carol, uint64(6))
	require.Equal(t, carol, f.ok(alice, "resolver(bytes32)", site).addr(0))
	require.Equal(t, uint64(6), f.ok(alice, "ttl(bytes32)", site)[0])
}

func TestSetOwnerToZeroClearsRecords(t *testing.T) {
	f := setup(t)
	f.mint()
	f.fill(site)
	require.Equal(t, word(1), f.raw("node.version", site))
	f.ok(alice, setOwner, site, Address{})
	require.Equal(t, word(2), f.raw("node.version", site))
	f.empty(site, Address{}, Contract, Hash{})
	f.fails(alice, "Unauthorised", setText, site, "key", "new")
	require.Equal(t, alice, f.ok(alice, "ownerOf(uint256)", id).addr(0))
	f.ok(alice, reclaim, id, alice)
	f.empty(site, alice, Contract, Hash{})
}

func TestExpiryBoundary(t *testing.T) {
	f := setup(t)
	f.fails(alice, "NonexistentToken", "getApproved(uint256)", id)
	expiry := f.mint()
	f.ok(Contract, registerID, big.NewInt(9), alice, big.NewInt(year))
	require.Equal(t, int64(2), f.ok(alice, "balanceOf(address)", alice).num(0).Int64())
	f.ok(alice, "approve(address,uint256)", carol, id)
	f.fill(site)
	child := f.ok(alice, sub, site, word(7), alice).hash(0)
	f.fill(child)
	f.evm.Context.Time = expiry
	for _, sig := range []string{"ownerOf(uint256)", "getApproved(uint256)"} {
		f.fails(alice, "NonexistentToken", sig, id)
	}
	f.fails(alice, "NonexistentToken", move, alice, bob, id)
	f.fails(alice, "Unauthorised", setText, child, "key", "bad")
	f.evm.Context.Time += Defaults().Grace
	require.False(t, f.ok(bob, "available(uint256)", id)[0].(bool))
	require.Equal(t, content, f.ok(bob, "contenthash(bytes32)", child)[0])
	f.fails(Contract, "InvalidRegistration", renewID, id, big.NewInt(90*86400))
	snapshot := f.db.Snapshot()
	f.ok(Contract, renewID, id, big.NewInt(year))
	f.db.RevertToSnapshot(snapshot)
	f.evm.Context.Time++
	require.True(t, f.ok(bob, "available(uint256)", id)[0].(bool))
	f.fails(Contract, "InvalidRegistration", renewID, id, big.NewInt(year))
	f.empty(site, Address{}, Address{}, digest)
	f.empty(child, Address{}, Address{}, digest)
	i := len(f.db.Logs())
	f.ok(Contract, registerID, id, bob, big.NewInt(year))
	f.eventsSince(i, "Transfer(address,address,uint256)", "AddrChanged(bytes32,address)", "ContenthashChanged(bytes32,bytes)", "NewResolver(bytes32,address)", "NewTTL(bytes32,uint64)", "NewOwner(bytes32,bytes32,address)", "Transfer(address,address,uint256)", "NameRegistered(uint256,address,uint256)")
	f.empty(site, bob, Contract, Hash{})
	require.Equal(t, Address{}, f.ok(bob, "getApproved(uint256)", id).addr(0))
	require.Equal(t, int64(1), f.ok(bob, "balanceOf(address)", alice).num(0).Int64())
	f.empty(child, Address{}, Address{}, digest)
	f.ok(bob, sub, site, word(7), alice)
	f.empty(child, alice, Contract, Hash{})
}
func TestDescendants(t *testing.T) {
	f := setup(t)
	f.mint()
	n := site
	for d := 1; d <= 8; d++ {
		n = f.ok(alice, sub, n, word(9), alice).hash(0)
		require.Equal(t, word(uint64(d)), f.raw("node.depth", n))
	}
	f.fails(alice, "InvalidRecord", sub, n, word(9), alice)
	f.fill(n)
	middle := Child(site, word(9))
	f.ok(alice, subRecord, site, word(9), bob, Address{}, uint64(9))
	f.empty(n, Address{}, Address{}, digest)
	f.ok(bob, setOwner, middle, alice)
	f.empty(n, Address{}, Address{}, digest)
	f.ok(alice, move, alice, bob, id)
	f.ok(bob, move, bob, alice, id)
	f.ok(alice, sub, site, word(9), alice)
	f.empty(middle, alice, Contract, Hash{})
	f.empty(n, Address{}, Address{}, digest)
	f.db.SetState(Contract, Slot("node.version", site), Hash{})
	f.empty(site, Address{}, Address{}, Hash{})
}
func TestOperatorsAndReverse(t *testing.T) {
	f := setup(t)
	f.mint()
	f.ok(alice, "setApprovalForAll(address,bool)", bob, true)
	require.True(t, f.ok(bob, "isApprovedForAll(address,address)", alice, bob)[0].(bool))
	f.fails(bob, "Unauthorised", setAddr, site, bob)
	f.fails(bob, "Unauthorised", reclaim, id, bob)
	f.ok(alice, "setRecordsApprovalForAll(address,bool)", carol, true)
	f.ok(carol, setAddr, site, bob)
	f.ok(carol, setTTL, site, uint64(6))
	f.fails(carol, "Unauthorised", sub, site, word(1), carol)
	f.fails(carol, "Unauthorised", move, alice, carol, id)
	f.ok(bob, move, alice, bob, id)
	n := f.ok(alice, reverseName, "old").hash(0)
	require.Equal(t, Child(AddrReverseNode, crypto.Keccak256Hash([]byte(strings.ToLower(alice.Hex()[2:])))), n)
	f.ok(alice, setHash, n, content)
	f.ok(alice, reverseName, "new")
	require.Equal(t, content, f.ok(alice, "contenthash(bytes32)", n)[0])
	f.fails(carol, "Unauthorised", setText, n, "key", "bad")
	f.fails(carol, "Unauthorised", reverseAddr, alice, alice, Contract, "bad")
	f.fails(alice, "InvalidConfiguration", reverseAddr, alice, alice, bob, "bad")
	f.ok(alice, reverseAddr, alice, bob, Contract, "ok")
	require.Equal(t, bob, f.ok(bob, "owner(bytes32)", n).addr(0))
	require.Equal(t, "ok", f.ok(bob, "name(bytes32)", n)[0])
	require.Equal(t, Hash{}, f.db.GetState(Contract, DigestSlot(n)))
}
func TestRegistryRoots(t *testing.T) {
	f := setup(t)
	for _, n := range []Hash{{}, PaxNode, ReverseNode, AddrReverseNode} {
		for _, who := range []Address{gov, alice, Contract} {
			f.fails(who, "Unauthorised", setOwner, n, bob)
			f.fails(who, "Unauthorised", setTTL, n, uint64(1))
			f.fails(who, "Unauthorised", setResolver, n, bob)
			f.fails(who, "Unauthorised", sub, n, word(1), alice)
			f.fails(who, "Unauthorised", setAddr, n, alice)
		}
		require.Equal(t, Contract, f.ok(bob, "owner(bytes32)", n).addr(0))
	}
}
func TestRecordsAndMulticall(t *testing.T) {
	f := setup(t)
	f.mint()
	key, value := strings.Repeat("k", 128), strings.Repeat("v", 2048)
	f.ok(alice, setText, site, key, value)
	require.Equal(t, value, f.ok(alice, "text(bytes32,string)", site, key)[0])
	f.fails(alice, "InvalidRecord", setText, site, key+"k", value)
	f.fails(alice, "InvalidRecord", setText, site, key, value+"v")
	f.ok(alice, setName, site, value[:255])
	f.fails(alice, "InvalidRecord", setName, site, value[:256])
	f.fails(alice, "PaxContenthashForm", setHash, site, append(content, 0))
	f.fails(alice, "PaxContenthashForm", setHash, site, make([]byte, 36))
	f.ok(alice, setHash, site, content)
	f.ok(alice, setHash, site, []byte{})
	readCall := input("addr(bytes32)", site)
	writeCall := input(setAddr, site, bob)
	calls := [][]byte{writeCall, readCall}
	want := addressWord(bob)
	require.Equal(t, want[:], f.ok(alice, multi, calls)[0].([][]byte)[1])
	f.fails(bob, "Unauthorised", multi, calls)
	f.fails(alice, "InvalidRecord", multi, [][]byte{input(multi, calls)})
	f.fails(alice, "InvalidRecord", multi, [][]byte{input(setTTL, site, uint64(5))})
	f.fails(alice, "InvalidRecord", multi, make([][]byte, 17))
	out, _, err := f.evm.StaticCall(alice, Contract, input(multi, calls), gasLimit)
	f.reverted(out, err, "Unauthorised")
	f.ok(gov, "pause()")
	f.fails(alice, "NamesPaused", multi, calls)
	_, _, err = f.evm.StaticCall(alice, Contract, input(multi, [][]byte{readCall}), gasLimit)
	require.NoError(t, err)
}
func TestReceiver(t *testing.T) {
	f := setup(t)
	f.mint()
	f.db.SetCode(bob, common.FromHex("60ff6000526001601ffd"))
	out, _, err := f.evm.Call(alice, Contract, input(safe, alice, bob, id), gasLimit, new(uint256.Int))
	require.Error(t, err)
	require.Equal(t, []byte{255}, out)
	f.db.SetCode(bob, common.FromHex("60206000f3"))
	f.fails(alice, "InvalidRecipient", safe, alice, bob, id)
	// Copy a transfer from the receiver's code and call names before returning the magic word.
	code := common.FromHex("60646000600039600060006064600060006110285af160005563150b7a0260e01b60005260206000f3")
	code[3] = byte(len(code))
	f.db.SetCode(bob, append(code, input(move, bob, carol, id)...))
	f.ok(alice, "safeTransferFrom(address,address,uint256,bytes)", alice, bob, id, []byte{1})
	require.Equal(t, word(1), f.db.GetState(bob, Hash{}))
	require.Equal(t, carol, f.ok(alice, "ownerOf(uint256)", id).addr(0))
	require.Equal(t, carol, f.ok(alice, "owner(bytes32)", site).addr(0))
}
