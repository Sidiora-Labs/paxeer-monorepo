package names

import (
	"math/big"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/core/tracing"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

const (
	registerSig = "register((string,address,uint256,bytes32,address,bytes[],uint8,bytes32))"
	renewSig    = "renew(string,uint256)"
	rent        = "rentPrice(string,uint256)"
	commit      = "commit(bytes32)"
)

func request(label string, owner Address) registration {
	return registration{Label: label, Owner: owner, Duration: big.NewInt(year), Secret: word(21), Resolver: Contract, Referrer: word(2)}
}
func (f *fixture) commit(who Address, r registration) Hash {
	f.t.Helper()
	h := f.ok(who, commitSig, r).hash(0)
	require.Equal(f.t, crypto.Keccak256Hash(input(registerSig, r)[4:]), h)
	f.ok(who, commit, h)
	return h
}
func (f *fixture) fund(who Address, amount *big.Int) {
	f.db.SetBalance(who, uint256.MustFromBig(amount), tracing.BalanceChangeUnspecified)
}
func (f *fixture) balance(who Address) *big.Int { return f.db.GetBalance(who).ToBig() }
func TestMakeCommitmentRecordLimit(t *testing.T) {
	f := setup(t)
	r := request("example", alice)
	r.Data = make([][]byte, 16)
	f.ok(alice, commitSig, r)
	r.Data = append(r.Data, []byte{})
	f.fails(alice, "InvalidRecord", commitSig, r)
	f.fails(alice, "InvalidRecord", registerSig, r)
}

func TestSettlement(t *testing.T) {
	for _, who := range []Address{alice, gov} {
		f := setup(t)
		cost := new(big.Int).Mul(big.NewInt(50), big.NewInt(1e18))
		payment := new(big.Int).Add(cost, big.NewInt(7))
		f.fund(who, new(big.Int).Mul(cost, big.NewInt(3)))
		f.fund(Contract, big.NewInt(3))
		f.db.SetCode(gov, []byte{0xfe})
		r := request("abc", who)
		h := f.commit(who, r)
		f.evm.Context.Time += 60
		start := f.balance(who)
		low := new(big.Int).Sub(cost, big.NewInt(1))
		out, _, err := f.evm.Call(who, Contract, input(registerSig, r), gasLimit, uint256.MustFromBig(low))
		f.reverted(out, err, "InsufficientPayment")
		require.Equal(t, start, f.balance(who))
		var moves []*big.Int
		f.evm.Config.Tracer = &tracing.Hooks{OnEnter: func(_ int, _ byte, from, to Address, _ []byte, _ uint64, value *big.Int) {
			if from == Contract {
				moves = append(moves, value)
			}
		}}
		f.pay(who, payment, registerSig, r)
		require.Equal(t, []*big.Int{cost, big.NewInt(7)}, moves)
		require.Zero(t, f.ok(who, "commitments(bytes32)", h).num(0).Sign())
		require.Equal(t, big.NewInt(3), f.balance(Contract))
		f.pay(who, payment, renewSig, "abc", big.NewInt(year))
		require.Equal(t, big.NewInt(3), f.balance(Contract))
		if who == gov {
			require.Equal(t, start, f.balance(who))
		} else {
			require.Equal(t, cost, f.balance(who))
			require.Equal(t, new(big.Int).Mul(cost, big.NewInt(2)), f.balance(gov))
		}
	}
}
func TestRegistration(t *testing.T) {
	f := setup(t)
	r := request("example", alice)
	label := crypto.Keccak256Hash([]byte(r.Label))
	n := Child(PaxNode, label)
	r.Data = [][]byte{input(setAddr, n, alice), input(setHash, n, content), input(setText, n, "key", "text"), input(setName, n, "name")}
	r.ReverseRecord = 1
	f.fails(alice, "CommitmentMissing", registerSig, r)
	h := f.commit(carol, r)
	f.fails(bob, "InvalidRegistration", registerSig, r)
	f.evm.Context.Time += 59
	f.fails(alice, "CommitmentTooNew", registerSig, r)
	f.fails(bob, "CommitmentExists", commit, h)
	f.evm.Context.Time++
	i := len(f.db.Logs())
	f.ok(alice, registerSig, r)
	f.eventsSince(i, "NewOwner(bytes32,bytes32,address)", "Transfer(address,address,uint256)", "NameRegistered(uint256,address,uint256)",
		"NewResolver(bytes32,address)", "NewTTL(bytes32,uint64)", "AddrChanged(bytes32,address)", "ContenthashChanged(bytes32,bytes)", "TextChanged(bytes32,string,string,string)", "NameChanged(bytes32,string)",
		"NewOwner(bytes32,bytes32,address)", "Transfer(address,address,uint256)",
		"NewOwner(bytes32,bytes32,address)", "NewResolver(bytes32,address)", "NewTTL(bytes32,uint64)", "NameChanged(bytes32,string)", "NewOwner(bytes32,bytes32,address)", "NewResolver(bytes32,address)", "NewTTL(bytes32,uint64)",
		"NameRegistered(string,bytes32,address,uint256,uint256,bytes32)")
	require.Equal(t, alice, f.ok(alice, "ownerOf(uint256)", label.Big()).addr(0))
	require.Equal(t, alice, f.ok(alice, "addr(bytes32)", n).addr(0))
	require.Equal(t, digest, f.db.GetState(Contract, DigestSlot(n)))
	require.Equal(t, "text", f.ok(alice, "text(bytes32,string)", n, "key")[0])
	require.Equal(t, "name", f.ok(alice, "name(bytes32)", n)[0])
	rev := f.ok(alice, "node(address)", alice).hash(0)
	require.Equal(t, "example.pax", f.ok(alice, "name(bytes32)", rev)[0])
	f.fails(alice, "NameUnavailable", registerSig, r)
	r = request("reservedx", bob)
	label = crypto.Keccak256Hash([]byte(r.Label))
	f.ok(gov, "setReserved(bytes32,bool)", label, true)
	require.False(t, f.ok(gov, "available(string)", r.Label)[0].(bool))
	h = f.commit(alice, r)
	f.evm.Context.Time += 86400
	f.fails(alice, "NameUnavailable", registerSig, r)
	f.fails(bob, "CommitmentExists", commit, h)
	f.evm.Context.Time++
	f.fails(gov, "CommitmentExpired", registerSig, r)
	f.commit(gov, r)
	f.evm.Context.Time += 60
	f.ok(gov, registerSig, r)
	f.ok(carol, renewSig, r.Label, r.Duration)
}

func TestRegistrationWithRecordsRequiresResolver(t *testing.T) {
	f := setup(t)
	r := request("abc", alice)
	label := crypto.Keccak256Hash([]byte(r.Label))
	n := Child(PaxNode, label)
	r.Resolver = Address{}
	r.Data = [][]byte{input(setAddr, n, alice)}
	h := f.commit(alice, r)
	committed := f.ok(alice, "commitments(bytes32)", h).num(0)
	f.evm.Context.Time += 60
	cost := f.ok(alice, rent, r.Label, r.Duration).num(0)
	require.Positive(t, cost.Sign())
	f.fund(alice, cost)
	before := len(f.db.Logs())
	out, _, err := f.evm.Call(alice, Contract, input(registerSig, r), gasLimit, uint256.MustFromBig(cost))
	f.reverted(out, err, "InvalidConfiguration")
	require.Len(t, f.db.Logs(), before)
	require.Equal(t, committed, f.ok(alice, "commitments(bytes32)", h).num(0))
	require.True(t, f.ok(alice, "available(string)", r.Label)[0].(bool))
	f.fails(alice, "NonexistentToken", "ownerOf(uint256)", label.Big())
	f.empty(n, Address{}, Address{}, Hash{})
	require.Equal(t, cost, f.balance(alice))
	require.Zero(t, f.balance(Contract).Sign())
	require.Zero(t, f.balance(gov).Sign())
}

func TestRecordRestrictions(t *testing.T) {
	f := setup(t)
	r := request("record", bob)
	n := Child(PaxNode, crypto.Keccak256Hash([]byte(r.Label)))
	r.Resolver = carol
	f.commit(alice, r)
	f.evm.Context.Time += 60
	f.fails(alice, "InvalidConfiguration", registerSig, r)
	r.Resolver = Contract
	bad := input(setAddr, n, alice)
	bad[36] = 1
	for i, b := range [][]byte{input(setAddr, site, alice), input(setTTL, n, uint64(1)), input("addr(bytes32)", n), input(setText, n, "x", strings.Repeat("a", 2049)), bad} {
		r.Data = [][]byte{input(setHash, n, content), b}
		h := f.commit(alice, r)
		f.evm.Context.Time += 60
		why := "InvalidRecord"
		if i == 4 {
			why = ""
		}
		f.fails(alice, why, registerSig, r)
		require.NotZero(t, f.raw("commitment.time", h))
		require.Zero(t, f.raw("node.version", n))
	}
}
func TestTerms(t *testing.T) {
	for _, d := range []int64{28*86400 - 1, 28 * 86400, 1826 * 86400, 1826*86400 + 1} {
		f := setup(t)
		r := request("labels", alice)
		r.Duration = big.NewInt(d)
		f.commit(alice, r)
		f.evm.Context.Time += 60
		if d < 28*86400 || d > 1826*86400 {
			f.fails(alice, "InvalidRegistration", registerSig, r)
			f.fails(Contract, "InvalidRegistration", registerID, id, alice, r.Duration)
			f.mint()
			f.fails(Contract, "InvalidRegistration", renewID, id, r.Duration)
			f.fails(alice, "InvalidRegistration", renewSig, r.Label, r.Duration)
		} else {
			f.ok(alice, registerSig, r)
			f.ok(Contract, registerID, id, alice, r.Duration)
			f.evm.Context.Time += uint64(d)
			f.ok(Contract, renewID, id, r.Duration)
			f.ok(bob, renewSig, r.Label, r.Duration)
		}
	}
	f := setup(t)
	for _, s := range []string{"ab", "Aaa", "a.b", "-abc", "abc-", strings.Repeat("z", 64)} {
		f.fails(alice, "InvalidLabel", rent, s, big.NewInt(year))
	}
	require.Equal(t, big.NewInt(5e18), f.ok(alice, rent, "abcd", big.NewInt(year)).num(0))
	require.Zero(t, f.ok(alice, rent, strings.Repeat("z", 63), big.NewInt(year)).num(0).Sign())
}

func TestQuotesAndRecordPrecedence(t *testing.T) {
	f := setup(t)
	f.mint()
	for _, d := range []int64{0, 86400, 1827 * 86400} {
		cost := new(big.Int).Mul(big.NewInt(5e18), big.NewInt(d))
		require.Equal(t, 0, cost.Div(cost, big.NewInt(year)).Cmp(f.ok(alice, rent, "abcd", big.NewInt(d)).num(0)))
	}
	key := strings.Repeat("x", 129)
	require.Empty(t, f.ok(alice, "text(bytes32,string)", site, key).str(0))
	f.fails(bob, "Unauthorised", setText, site, key, "")
	f.ok(gov, "freeze(bytes32)", site)
	f.fails(alice, "NodeFrozen", setText, site, key, "")
	f.fails(alice, "NodeFrozen", multi, [][]byte{input(setHash, site, []byte{1}), {}})
}
