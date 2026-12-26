package names

import (
	"math/big"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/holiman/uint256"
)

type registration struct {
	Label         string
	Owner         Address
	Duration      *big.Int
	Secret        [32]byte
	Resolver      Address
	Data          [][]byte
	ReverseRecord uint8
	Referrer      [32]byte
}

func (c *call) controller(m method, a args) []byte {
	switch m.RawName {
	case "commit":
		h := a.hash(0)
		if c.has("commitment.exists", h) {
			end := new(big.Int).Add(c.num("commitment.time", h), c.num("param.maxCommitmentAge"))
			check(c.now().Cmp(end) > 0, "CommitmentExists")
		}
		c.put("commitment.time", word(c.evm.Context.Time), h)
		c.put("commitment.exists", word(1), h)
	case "register":
		r := abi.ConvertType(a[0], new(registration)).(*registration)
		c.register(r, c.hash(pack(m.Inputs, a...)))
	case "renew":
		label, duration := a.str(0), a.num(1)
		cost := c.price(label, duration)
		check(c.value.Cmp(cost) >= 0, "InsufficientPayment")
		h := c.hash([]byte(label))
		end := c.renewID(h.Big(), duration)
		c.settle(cost)
		c.emit("NameRenewed(string,bytes32,uint256,uint256)", label, h, cost, end)
	default:
		panic(m.Sig)
	}
	return nil
}

func (c *call) register(r *registration, commitment Hash) {
	check(validLabel(r.Label), "InvalidLabel")
	h := c.hash([]byte(r.Label))
	check((!c.has("param.reserved", h) || c.caller == c.addr("param.governance")) && c.availableID(h.Big()), "NameUnavailable")
	check(validAuthority(r.Owner) && (r.ReverseRecord == 0 || r.ReverseRecord == 1 && r.Owner == c.caller), "InvalidRegistration")
	c.term(r.Duration)
	check(c.has("commitment.exists", commitment), "CommitmentMissing")
	age := new(big.Int).Sub(c.now(), c.num("commitment.time", commitment))
	check(age.Cmp(c.num("param.minCommitmentAge")) >= 0, "CommitmentTooNew")
	check(age.Cmp(c.num("param.maxCommitmentAge")) <= 0, "CommitmentExpired")
	cost := c.price(r.Label, r.Duration)
	check(c.value.Cmp(cost) >= 0, "InsufficientPayment")
	check(r.Resolver == Contract || r.Resolver == (Address{}) && len(r.Data) == 0, "InvalidConfiguration")
	n := c.child(PaxNode, h)
	calls := records(r.Data, &n)
	c.put("commitment.time", Hash{}, commitment)
	c.put("commitment.exists", Hash{}, commitment)
	end := c.registerID(h.Big(), Contract, r.Duration)
	c.setResolver(n, r.Resolver)
	c.setTTL(n, 0)
	for _, inner := range calls {
		c.resolver(inner.m, inner.a, true)
	}
	c.transfer(h.Big(), Contract, r.Owner, true)
	if r.ReverseRecord == 1 {
		c.setReverse(c.caller, r.Owner, r.Label+".pax")
	}
	c.settle(cost)
	c.emit("NameRegistered(string,bytes32,address,uint256,uint256,bytes32)", r.Label, h, r.Owner, cost, end, Hash(r.Referrer))
}

func (c *call) settle(cost *big.Int) {
	if cost.Sign() != 0 {
		c.send(c.addr("param.treasury"), cost)
	}
	if refund := new(big.Int).Sub(c.value, cost); refund.Sign() != 0 {
		c.send(c.caller, refund)
	}
}
func (c *call) send(to Address, amount *big.Int) {
	c.charge(9000)
	value, overflow := uint256.FromBig(amount)
	db := c.evm.StateDB
	check(!overflow && db.GetBalance(Contract).Cmp(value) >= 0, "PaymentFailed")
	_, overflow = new(uint256.Int).AddOverflow(db.GetBalance(to), value)
	check(!overflow, "PaymentFailed")
	if c.hooks != nil && c.hooks.OnEnter != nil {
		c.hooks.OnEnter(c.evm.Depth, byte(vm.CALL), Contract, to, nil, c.gas, amount)
	}
	c.evm.Context.Transfer(db, Contract, to, value)
	err := db.Error()
	if c.hooks != nil && c.hooks.OnExit != nil {
		c.hooks.OnExit(c.evm.Depth, nil, 0, err, err != nil)
	}
	check(err == nil, "PaymentFailed")
}
