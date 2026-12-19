package feed

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"syscall"

	"github.com/Sidiora-Labs/Paxeer-X-Network/layerxproof/verify"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/sequencer/wal"
)

type Log struct {
	Ord      int      `json:"ord"`
	Address  string   `json:"address"`
	Topics   []string `json:"topics"`
	Data     string   `json:"data"`
	LogIndex string   `json:"logIndex,omitempty"`
}
type Tx struct {
	Seq         uint64  `json:"seq"`
	Index       uint32  `json:"index"`
	Hash        string  `json:"hash"`
	From        string  `json:"from"`
	To          *string `json:"to"`
	Nonce       uint64  `json:"nonce"`
	Status      int     `json:"status"`
	Error       string  `json:"error"`
	GasUsed     string  `json:"gasUsed"`
	Return      string  `json:"return"`
	Logs        []Log   `json:"logs"`
	Receipt     []byte  `json:"receipt"`
	KeyEpoch    uint64  `json:"keyEpoch"`
	KeyID       string  `json:"keyId"`
	SignedAtMs  uint64  `json:"signedAtMs"`
	RelayedAtMs int64   `json:"relayedAtMs"`
	Raw         []byte  `json:"raw"`
	Native      bool    `json:"native"`
}
type Hello struct {
	Chain     int    `json:"chain"`
	HeadSeq   uint64 `json:"headSeq"`
	OldestSeq uint64 `json:"oldestSeq"`
}
type Event struct {
	V    int    `json:"v"`
	Type string `json:"type"`
	*Hello
	*Tx
	Height  uint64  `json:"height,omitempty"`
	LastSeq *uint64 `json:"lastSeq,omitempty"`
	FromSeq uint64  `json:"fromSeq,omitempty"`
	ToSeq   uint64  `json:"toSeq,omitempty"`
	Reason  string  `json:"reason,omitempty"`
}

func Gap(from, to uint64, reason string) Event {
	return Event{V: 1, Type: "gap", FromSeq: from, ToSeq: to, Reason: reason}
}
func (e Event) End() uint64 {
	if e.Tx != nil {
		return e.Seq
	}
	return e.ToSeq
}

type Packet struct {
	Entry []byte
	At    int64
	Last  uint64
	Gap   string
}
type Key struct {
	KeyID, PublicKey        string
	FirstHeight, LastHeight uint64
}
type Pins map[string]Key

func Load(path string) (Pins, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var set struct{ Keys []Key }
	if err = json.Unmarshal(b, &set); err != nil {
		return nil, err
	}
	pins := Pins{}
	for _, k := range set.Keys {
		pub, err := hex.DecodeString(strings.TrimPrefix(k.PublicKey, "0x"))
		if err != nil || len(pub) != 32 || len(k.KeyID) != 66 || k.LastHeight < k.FirstHeight {
			return nil, errors.New("invalid receipt pin")
		}
		pins[k.KeyID] = k
	}
	if len(pins) == 0 {
		return nil, errors.New("no pins")
	}
	return pins, nil
}
func Secret(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return "", err
	}
	if !st.Mode().IsRegular() || st.Mode().Perm()&077 != 0 || st.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) || st.Size() > 65536 {
		return "", errors.New("expected private owner-only file")
	}
	b := make([]byte, st.Size())
	if _, err = f.ReadAt(b, 0); err != nil {
		return "", err
	}
	s := strings.TrimSpace(string(b))
	if len(s) < 32 {
		return "", errors.New("short secret")
	}
	return s, nil
}
func hx(b []byte) string { return "0x" + hex.EncodeToString(b) }

var invalid = errors.New("invalid receipt or execution data")

func (pins Pins) Transaction(a *wal.Accept, at int64) (Event, error) {
	// Select by validity window, then authenticate the key ID inside the signature.
	for id, k := range pins {
		if a.Height < k.FirstHeight || a.Height > k.LastHeight {
			continue
		}
		pub, err := hex.DecodeString(strings.TrimPrefix(k.PublicKey, "0x"))
		if err != nil || len(pub) != 32 {
			continue
		}
		v, err := verify.ReceiptSignature(a.Receipt, [32]byte(pub))
		if err != nil {
			continue
		}
		r := v.Receipt
		if hx(r.ContextHash[:]) != id {
			continue
		}
		be := binary.BigEndian
		if r.ProtocolVersion != 2 || r.ModuleVersion != 1 || r.ParameterVersion != 0 || r.Supply != nil || r.ProgramOutcome != nil || r.GlobalSequence != a.Seq || [24]byte(r.BatchID[:24]) != [24]byte{} || be.Uint64(r.BatchID[24:]) != a.Height || len(r.Effects) != 1+len(a.LogData) || r.ResultCode < 0 || r.ResultCode > 1 || sha256.Sum256(a.ReturnData) != r.ActivityRoot {
			return Event{}, invalid
		}
		summary := r.Effects[0]
		b := summary.Body
		d := sha256.Sum256([]byte(a.VMError))
		if summary.Kind != 1 || summary.Ordinal != 0 || summary.ModuleID != r.ModuleID || len(b) < 110 || len(b) != 109+int(b[108]) || !bytes.Equal(d[:], b[68:100]) || int(be.Uint32(b[100:])) != len(a.ReturnData) || int(be.Uint32(b[104:])) != len(a.LogData) {
			return Event{}, invalid
		}
		tx := &Tx{Seq: a.Seq, Index: be.Uint32(b[24:]), Hash: hx(r.ActivityID[:]), From: hx(r.From[12:]), Nonce: r.FromSequence, Status: 1 - int(r.ResultCode), Error: a.VMError, GasUsed: fmt.Sprintf("0x%x", be.Uint64(b)), Return: hx(a.ReturnData), Receipt: a.Receipt, KeyEpoch: k.FirstHeight, KeyID: id, SignedAtMs: r.Timestamp, RelayedAtMs: at, Raw: a.Tx, Native: r.Operation == 255, Logs: make([]Log, len(a.LogData))}
		if !tx.Native {
			to := hx(r.To[12:])
			tx.To = &to
		}
		for i, data := range a.LogData {
			ef := r.Effects[i+1]
			body := ef.Body
			digest := sha256.Sum256(data)
			if ef.Kind != 3 || int(ef.Ordinal) != i+1 || ef.ModuleID != r.ModuleID || len(body) < 53 || body[20] > 4 || len(body) != 53+32*int(body[20]) || !bytes.Equal(body[len(body)-32:], digest[:]) {
				return Event{}, invalid
			}
			l := Log{Ord: i, Address: hx(body[:20]), Topics: make([]string, body[20]), Data: hx(data)}
			for j := range l.Topics {
				l.Topics[j] = hx(body[21+j*32 : 53+j*32])
			}
			tx.Logs[i] = l
		}
		return Event{V: 1, Type: "tx", Height: a.Height, Tx: tx}, nil
	}
	return Event{}, invalid
}
