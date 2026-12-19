package feed

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/layerxproof/codec"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/sequencer/wal"
)

// Minimal signed layout v1 with a single log and a distinct return value.
func signed(t *testing.T) (Pins, *wal.Accept) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id := sha256.Sum256(pub)
	a := &wal.Accept{Height: 2, Seq: 1, LogData: [][]byte{{4}}, ReturnData: []byte{5}}
	be := binary.BigEndian
	b := []byte{0, 2, 0x52, 1, 0, 2}
	word := func(v [32]byte) { b = be.AppendUint32(b, 32); b = append(b, v[:]...) }
	pad := func(n int) { b = append(b, make([]byte, n)...) }
	word([32]byte{1})
	b = be.AppendUint64(b, 1)
	zero := [32]byte{}
	word(zero)
	word([32]byte{1})

	word(sha256.Sum256(a.ReturnData))
	b = be.AppendUint32(b, 0)
	b = be.AppendUint32(b, 2)
	effect := func(i, kind byte, body []byte) {
		b = append(b, 0, 12, 0, i, 0, 0, kind, 0)
		word(zero)
		b = be.AppendUint32(b, uint32(len(body)))
		b = append(b, body...)
	}
	summary := make([]byte, 110)
	digest := sha256.Sum256(nil)
	copy(summary[68:], digest[:])
	summary[103] = 1
	summary[107] = 1
	summary[108] = 1
	summary[109] = 'u'
	effect(0, 1, summary)
	data := sha256.Sum256(a.LogData[0])
	effect(1, 3, append(make([]byte, 21), data[:]...))
	pad(16)
	word([32]byte{31: 2})
	b = append(b, 0, 12, 0, 0, 0, 1, 0, 0, 0, 0, 0)
	word(zero)
	pad(16)
	word(zero)
	pad(40)
	word(zero)
	pad(32)
	word(zero)
	word(zero)
	word(id)
	b = be.AppendUint64(b, 1)
	d := codec.ReceiptDigest(append(b, 0))
	a.Receipt = append(append(b, 1, 0, 0, 0, 64), ed25519.Sign(priv, d[:])...)
	return Pins{hx(id[:]): {PublicKey: hx(pub), FirstHeight: 1, LastHeight: 5}}, a
}
func TestPinnedSignature(t *testing.T) {
	pins, a := signed(t)
	if _, err := codec.DecodeReceipt(a.Receipt); err != nil {
		t.Fatal(err)
	}
	e, err := pins.Transaction(a, 1)
	if err != nil || len(e.Logs) != 1 || e.Logs[0].Data != "0x04" {
		t.Fatal(err)
	}
	for id, k := range pins {
		pub, _, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		k.PublicKey = hx(pub)
		pins[id] = k
	}
	if _, err := pins.Transaction(a, 1); err == nil {
		t.Fatal("wrong signer accepted")
	}
}
func TestTamperedLog(t *testing.T) {
	pins, a := signed(t)
	a.LogData[0][0]++
	if _, err := pins.Transaction(a, 1); err == nil {
		t.Fatal("tampered log accepted")
	}
}
