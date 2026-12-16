package sender

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"math/big"
	"strconv"
	"strings"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

type Method string

const (
	Place         Method = "placeOrder"
	Cancel        Method = "cancelOrder"
	CancelClient  Method = "cancelByCloid"
	maxGeneration        = 1<<48 - 1
)

type Client [16]byte

func (id Client) String() string     { return hex.EncodeToString(id[:]) }
func (id Client) generation() uint64 { return binary.BigEndian.Uint64(id[8:]) & maxGeneration }
func client(market uint64, buy bool, level byte, generation uint64) Client {
	var id Client
	binary.BigEndian.PutUint64(id[:], market)
	binary.BigEndian.PutUint64(id[8:], generation)
	id[8] = 0xb1
	if buy {
		id[8] = 0xb0
	}
	id[9] = level
	return id
}

// Request contains raw decimal integers in contract v1 units. Due is the
// incumbent's renewal/expiry deadline, distinct from the new wire deadline.
type Request struct {
	Method          Method
	Market          uint64
	Buy, ReduceOnly bool
	Level           byte
	Base, Limit     string
	Deadline        uint64
	Target          Client
	Gas             uint64
	PriceWei        string
	Priority        Priority
	Due             uint64
	Loss            string
}

type Envelope struct {
	Chain, Nonce, Value uint64
	Account, To         string
	Request             Request
	Client              Client
	OrderID, Digest     string
}

// Signer is a deterministic simulation seam. Its output never enters MMJ.
type Signer interface {
	Sign(Envelope, []byte) ([]byte, error)
}

func amount(s string) (*big.Int, bool) {
	if len(s) > 0 && len(s) <= 78 {
		if n, ok := new(big.Int).SetString(s, 10); ok && n.Sign() > 0 && n.BitLen() <= 256 && n.String() == s {
			return n, true
		}
	}
	return new(big.Int), false
}
func hash(data []byte) string { d := sha256.Sum256(data); return hex.EncodeToString(d[:]) }
func encode(x any) []byte {
	b, err := json.Marshal(x)
	if err != nil {
		panic(err)
	}
	return b
}
func units(n *big.Int) string {
	s := n.String()
	if len(s) <= 18 {
		s = strings.Repeat("0", 19-len(s)) + s
	}
	return s[:len(s)-18] + "." + s[len(s)-18:]
}

// Construct typed ABI values here. There is no caller-supplied selector,
// destination, leverage, protection, collateral or arbitrary calldata.
func (e Envelope) wire() ([]byte, error) {
	r := e.Request
	_, priceOK := amount(r.PriceWei)
	if e.Chain != contract.ChainID || e.To != contract.Perps || e.Value != 0 || e.Account == "" || !priceOK || r.Gas == 0 || e.Client == (Client{}) || r.Priority > Outer {
		return nil, ErrInvalid
	}
	if r.Loss != "" {
		if _, ok := amount(r.Loss); !ok && r.Loss != "0" {
			return nil, ErrInvalid
		}
	}
	market := new(big.Int).SetUint64(r.Market)
	if r.Method != Place {
		id, ok := amount(e.OrderID)
		if !ok || r.Target != e.Client || r.Base != "" || r.Limit != "" || r.Deadline != 0 || r.ReduceOnly || r.Buy || r.Level != 0 {
			return nil, ErrInvalid
		}
		switch r.Method {
		case Cancel:
			return contract.Venue.EncodeCall(contract.CancelOrderArgs{OrderId: id})
		case CancelClient:
			return contract.Venue.EncodeCall(contract.CancelByCloidArgs{MarketId: market, Cloid: e.Client})
		}
		return nil, ErrInvalid
	}
	if r.Priority == Emergency || r.Priority == Exit && !r.ReduceOnly || r.Target != (Client{}) || e.OrderID != "" || r.Market >= uint64(len(contract.Seed())) || r.Market == 11 || r.Market == 12 || r.Deadline == 0 || e.Client.generation() == 0 || client(r.Market, r.Buy, r.Level, e.Client.generation()) != e.Client {
		return nil, ErrInvalid
	}
	base, bok := amount(r.Base)
	limit, lok := amount(r.Limit)
	m := contract.Seed()[r.Market]
	tick, lot, err := m.Steps()
	if !bok || !lok || err != nil || new(big.Int).Mod(base, lot).Sign() != 0 || new(big.Int).Mod(limit, tick).Sign() != 0 {
		return nil, ErrInvalid
	}
	usd, err := contract.RequestUSD(base, limit)
	if err != nil {
		return nil, ErrInvalid
	}
	back, err := m.Base(usd, limit)
	scale := big.NewInt(contract.Scale)
	if err != nil || back.Cmp(base) != 0 || usd.Cmp(new(big.Int).Mul(scale, big.NewInt(10))) < 0 || usd.Cmp(new(big.Int).Mul(scale, big.NewInt(300000000))) > 0 {
		return nil, ErrInvalid
	}
	zero := new(big.Int)
	return contract.Venue.EncodeCall(contract.PlaceOrderArgs{P: contract.PlaceOrderArgsP{MarketId: market, IsLong: r.Buy, TimeInForce: 3, SizeUsd: usd, Leverage: scale, LimitPrice: limit, TriggerPrice: zero, AcceptablePrice: zero, CollateralAmount: zero, ReduceOnly: r.ReduceOnly, TakeProfitPrice: zero, StopLossPrice: zero, Deadline: r.Deadline, Cloid: e.Client}})
}

func (e Envelope) call() (sim.Call, error) {
	data, err := e.wire()
	if err != nil || hash(data) != e.Digest {
		return sim.Call{}, ErrInvalid
	}
	r := e.Request
	c := sim.Call{Account: e.Account, Nonce: &e.Nonce, Market: r.Market, GasPriceWei: r.PriceWei, GasUsed: r.Gas, Op: "cancel"}
	switch r.Method {
	case Place:
		base, _ := amount(r.Base)
		limit, _ := amount(r.Limit)
		usd, _ := contract.RequestUSD(base, limit)
		c.Op = "place"
		c.Buy = r.Buy
		c.TIF = 3
		c.Limit = units(limit)
		c.USD = units(usd)
		c.ReduceOnly = r.ReduceOnly
		c.Deadline = r.Deadline
		c.Cloid = string(e.Client[:])
	case Cancel:
		c.ID = e.OrderID
	case CancelClient:
		c.Cloid = string(e.Client[:])
	}
	return c, nil
}
func decimal(n uint64) string { return strconv.FormatUint(n, 10) }
