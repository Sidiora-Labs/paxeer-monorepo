package sender

import (
	"encoding/json"
	"errors"
	"math"
	"path/filepath"
	"sync"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
)

type Phase string

const (
	Reserved  Phase = "reserved"
	Signed    Phase = "signed"
	Submitted Phase = "submitted"
	Receipted Phase = "receipted"
	Success   Phase = "committed success"
	Revert    Phase = "committed revert"
)

type Transaction struct {
	Envelope
	Phase                                      Phase
	Intent, Attempt, Epoch                     uint64
	Approved, Hash, Included, Refusal, PaidWei string
	Height                                     int64
	Started                                    int64
	Unsafe                                     bool
}
type Status string

const (
	Unknown   Status = "unknown"
	Resting   Status = "resting"
	Partial   Status = "partial"
	Filled    Status = "filled"
	Expired   Status = "expired"
	Cancelled Status = "cancelled"
	Rejected  Status = "rejected"
)

type Order struct {
	Client                     Client
	ID, Base, Filled           string
	Market, Deadline, Sequence uint64
	Status                     Status
	CancelRequested, Pull      bool
	Buy, ReduceOnly            bool
	Limit                      string
}

func (o Order) Live() bool     { return o.Status == Resting || o.Status == Partial }
func (o Order) Reserved() bool { return o.Live() || o.Status == Unknown }

type State struct {
	Account, Head, Stop                             string
	Ledger                                          string
	Height, TimeMS                                  int64
	Epoch, Attempt, Generation, Committed, Rotation uint64
	Transactions                                    []Transaction
	Orders                                          map[string]Order
	History                                         []stamp
}

func (s State) clone() State {
	var v State
	if err := json.Unmarshal(encode(s), &v); err != nil {
		panic(err)
	}
	return v
}

type Approval func(State, Envelope) bool

// Manager serializes all operations, including Close. Its callbacks must be
// synchronous, local and non-reentrant. Each account has one fixed store.
type Manager struct {
	mu          sync.Mutex
	state       State
	journal     *recorder.Journal
	cfg         Config
	transport   Transport
	signer      Signer
	approve     Approval
	now         func() time.Time
	start       time.Time
	closed      bool
	replay      bool
	checkpoints map[string]State
	crash       func(string)
}

func Open(dir, account string, c Config, t Transport, signer Signer, approve Approval) (*Manager, error) {
	return open(dir, account, c, t, signer, approve, time.Now)
}
func open(dir, account string, c Config, t Transport, signer Signer, approve Approval, now func() time.Time) (*Manager, error) {
	if err := c.validate(); err != nil {
		return nil, err
	}
	if account == "" || len(account) > 19 || t == nil || signer == nil || approve == nil {
		return nil, ErrInvalid
	}
	path := filepath.Join(dir, hash([]byte(account))+".mmj")
	j, err := recorder.Open(path)
	if err != nil {
		return nil, err
	}
	fail := func(e error) (*Manager, error) { j.Close(); return nil, e }
	m := &Manager{journal: j, transport: t, signer: signer, approve: approve, now: now, start: now(), checkpoints: map[string]State{}, state: State{Account: account, Orders: map[string]Order{}}}
	if err = json.Unmarshal(encode(c), &m.cfg); err != nil {
		return fail(err)
	}
	_, err = recorder.Replay(path, func(entry recorder.Entry) error {
		if len(entry.Batch.Records) == 0 {
			return recorder.ErrCorrupt
		}
		r := entry.Batch.Records[0].Input
		var s State
		if r == nil || r.Source != "sender/v1" || json.Unmarshal([]byte(r.Raw["state"]), &s) != nil || s.Account != account || s.Orders == nil || s.Epoch < m.state.Epoch || s.Generation < m.state.Generation || s.Attempt < m.state.Attempt {
			return recorder.ErrCorrupt
		}
		if r.Raw["event"] == "checkpoint" {
			m.checkpoints[s.Head] = s.clone()
		}
		m.state = s
		return nil
	})
	if err != nil {
		return fail(err)
	}
	if m.state.Epoch == math.MaxUint64 {
		return fail(ErrStopped)
	}
	m.state.Epoch++
	if err = m.save("epoch"); err != nil {
		return fail(err)
	}
	if _, err = m.sync(); err != nil {
		return fail(err)
	}
	return m, nil
}
func (m *Manager) Close() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return ErrStopped
	}
	m.closed = true
	return m.journal.Close()
}
func (m *Manager) State() State {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.state.clone()
}
func (m *Manager) hit(event string) {
	if m.crash != nil {
		m.crash(event)
	}
}

func (m *Manager) save(event string, txs ...Transaction) error {
	if m.closed {
		return ErrStopped
	}
	now := m.now()
	s := &m.state
	clock := recorder.Clock{UTC: now.UnixNano(), Elapsed: max(0, now.Sub(m.start).Nanoseconds()), Session: decimal(s.Epoch)}
	records := []recorder.Record{{Clock: clock, Input: &recorder.Input{Source: "sender/v1", Raw: recorder.Fields{"event": event, "state": string(encode(s)), "config": hash(encode(m.cfg))}}}}
	for _, x := range txs {
		a := &recorder.Attempt{
			Chain: x.Chain, Account: x.Account, Epoch: x.Epoch, Nonce: x.Nonce,
			Attempt: x.Attempt, Decision: decimal(x.Intent), ClientID: x.Client.String(),
			PayloadDigest: x.Digest, Hash: x.Hash, State: string(x.Phase),
			Refusal: x.Refusal, Reconciliation: x.Included,
			Payload: recorder.Fields{"envelope": string(encode(x.Envelope)), "approval": x.Approved},
			Fees:    recorder.Fields{"gas": decimal(x.Request.Gas), "priceWei": x.Request.PriceWei},
			Reserve: recorder.Fields{"order": string(encode(s.Orders[x.Client.String()]))},
			Gas:     recorder.Fields{"paidWei": x.PaidWei}, Times: map[string]int64{event: clock.UTC},
		}
		records = append(records, recorder.Record{Clock: clock, Transaction: a})
	}
	if _, err := m.journal.Append(recorder.Batch{Records: records}); err != nil {
		m.closed = true
		m.journal.Close()
		return err
	}
	m.hit(event)
	return nil
}
func (m *Manager) stop(reason string) error {
	if m.state.Stop == "" {
		m.state.Stop = reason
		if err := m.save("stop"); err != nil {
			return err
		}
	}
	return ErrStopped
}

// Import advances the persistent watermark even for already terminal IDs.
func (m *Manager) Import(ids ...Client) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return ErrStopped
	}
	seen := map[Client]bool{}
	high := m.state.Generation
	for _, id := range ids {
		if seen[id] || id.generation() <= m.state.Generation || (id[8] != 0xb0 && id[8] != 0xb1) {
			return errors.New("duplicate or invalid imported client")
		}
		high = max(high, id.generation())
		seen[id] = true
	}
	m.state.Generation = high
	return m.save("import")
}

// OpenReplay uses the experiment's monotonic virtual UTC clock for the
// outbox, including rolling budgets. Open always uses the host clock.
func OpenReplay(dir, account string, c Config, t Transport, signer Signer, approve Approval, now func() time.Time) (*Manager, error) {
	if now == nil {
		return nil, ErrInvalid
	}
	m, err := open(dir, account, c, t, signer, approve, now)
	if err == nil {
		m.replay = true
	}
	return m, err
}
