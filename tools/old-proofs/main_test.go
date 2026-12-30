package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"maps"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/layerxproof/codec"
	"github.com/Sidiora-Labs/Paxeer-X-Network/layerxproof/testvectors"
)

// sections names the shared vectors of each check and maps its request fields
// to the vector fields. The verdicts in the vectors come from the Rust verifier.
var sections = map[string]struct {
	section string
	fields  map[string]string
	facts   map[string]string
}{
	"verifyEd25519": {"ed25519", map[string]string{
		"publicKey": "public_key", "domain": "domain", "message": "message", "signature": "signature",
	}, map[string]string{"digest": "digest"}},
	"verifyReceipt": {"receipts", map[string]string{
		"receipt": "receipt", "sequencerPublicKey": "public_key",
	}, map[string]string{
		"receiptDigest": "digest", "activityId": "activity_id", "globalSequence": "global_sequence",
		"resultCode": "result_code", "moduleId": "module_id", "operation": "operation", "asset": "asset",
		"amount": "amount", "resultingStateRoot": "resulting_state_root", "timestamp": "timestamp",
	}},
	"verifyReceiptInclusion": {"inclusion", map[string]string{
		"receipt": "receipt", "proof": "proof", "batchHeader": "header", "headerSignature": "header_signature",
		"sequencerId": "sequencer_id", "sequencerPublicKey": "public_key",
		"firstBatchNumber": "first_batch", "lastBatchNumber": "last_batch",
	}, map[string]string{
		"batch.headerDigest": "header_digest", "batch.receiptRoot": "receipt_root",
		"batch.resultingStateRoot": "resulting_state_root", "batch.batchNumber": "batch_number",
	}},
	"verifyStateProof": {"state", map[string]string{
		"witness": "witness", "stateRoot": "state_root",
	}, map[string]string{"moduleId": "module_id", "key": "key", "value": "value"}},
	"verifyDiscoveryProof": {"discovery", map[string]string{
		"payload": "payload", "proofMaterial": "proof_material", "programId": "program_id",
		"stalenessMs": "staleness_ms", "sequencerPublicKey": "public_key",
	}, map[string]string{
		"digest": "digest", "version": "version", "codeHash": "code_hash", "abiVersion": "abi_version",
		"observedSequence": "observed_sequence", "observedAt": "observed_at", "validThrough": "valid_through",
		"stateRoot": "state_root", "headReceiptDigest": "head_receipt_digest",
	}},
}

var testNow = time.UnixMilli(1758000000001)

func vectorsOf(t *testing.T, name string) []testvectors.Vector {
	t.Helper()
	fixture, err := testvectors.Load()
	if err != nil {
		t.Fatal(err)
	}
	vectors := fixture[sections[name].section]
	if len(vectors) == 0 {
		t.Fatalf("no vectors for %s", name)
	}
	return vectors
}

func requestOf(t *testing.T, name string, v testvectors.Vector) map[string]any {
	t.Helper()
	request := map[string]any{}
	for field, key := range sections[name].fields {
		value, ok := v.Fields[key]
		if !ok && field == "domain" {
			value, ok = "255", true
		}
		if !ok {
			t.Fatalf("%s: vector %s has no %s", name, v.Name, key)
		}
		request[field] = value
	}
	return request
}

func goodRequest(t *testing.T, name string) map[string]any {
	t.Helper()
	for _, v := range vectorsOf(t, name) {
		if v.Valid {
			return requestOf(t, name, v)
		}
	}
	t.Fatalf("%s: no good example", name)
	return nil
}

func call(t *testing.T, name string, request map[string]any, now time.Time) (int, map[string]any, string) {
	t.Helper()
	raw, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	return callRaw(t, name, string(raw), now)
}

func callRaw(t *testing.T, name, raw string, now time.Time) (int, map[string]any, string) {
	t.Helper()
	var stdout, stderr bytes.Buffer
	code := run([]string{name, "-"}, strings.NewReader(raw), &stdout, &stderr, now)
	var out map[string]any
	if code != exitInput {
		decoder := json.NewDecoder(&stdout)
		decoder.UseNumber()
		if err := decoder.Decode(&out); err != nil {
			t.Fatalf("%s: output is not JSON: %v", name, err)
		}
	}
	return code, out, stderr.String()
}

func fact(facts map[string]any, path string) string {
	var value any = facts
	for _, part := range strings.Split(path, ".") {
		level, _ := value.(map[string]any)
		value = level[part]
	}
	switch typed := value.(type) {
	case string:
		return strings.TrimPrefix(typed, "0x")
	case json.Number:
		return typed.String()
	default:
		return ""
	}
}

func TestEveryVectorGetsTheRustVerdict(t *testing.T) {
	for name, s := range sections {
		good, refused := 0, 0
		for _, v := range vectorsOf(t, name) {
			code, out, stderr := call(t, name, requestOf(t, name, v), testNow)
			if !v.Valid {
				refused++
				if code != exitRefused || out["valid"] != false || out["reason"] == nil || out["facts"] != nil {
					t.Errorf("%s/%s: want a refusal without facts, got code %d, %v %s", name, v.Name, code, out, stderr)
				}
				continue
			}
			good++
			if code != exitValid || out["valid"] != true || out["proves"] == nil || out["doesNotProve"] == nil {
				t.Errorf("%s/%s: want a pass, got code %d, %v %s", name, v.Name, code, out, stderr)
				continue
			}
			facts, _ := out["facts"].(map[string]any)
			for path, key := range s.facts {
				want, ok := v.Fields[key]
				if ok && fact(facts, path) != want {
					t.Errorf("%s/%s: %s is %q, want %q", name, v.Name, path, fact(facts, path), want)
				}
			}
		}
		if good == 0 || refused == 0 {
			t.Errorf("%s: %d good and %d refused examples, want some of each", name, good, refused)
		}
	}
}

// TestEveryAlteredBitIsRefused flips every bit of every hex field of a good
// example. Two places are not covered by a signature or a root: the last 32
// bytes of the discovery payload (headReceiptDigest), and the size of the module
// tree in a state witness, which changes no fact but refusedByOldAddress.
func TestEveryAlteredBitIsRefused(t *testing.T) {
	for name := range sections {
		good := goodRequest(t, name)
		_, unaltered, _ := call(t, name, good, testNow)
		for field, value := range good {
			raw, err := hex.DecodeString(value.(string))
			if err != nil || len(raw) < 32 && field != "message" {
				continue
			}
			open := map[int]bool{}
			for bit := range len(raw) * 8 {
				altered := append([]byte(nil), raw...)
				altered[bit/8] ^= 1 << (bit % 8)
				request := maps.Clone(good)
				request[field] = hex.EncodeToString(altered)
				code, out, _ := call(t, name, request, testNow)
				if code == exitRefused {
					continue
				}
				open[bit/8] = true
				if uncovered := map[string]string{
					"verifyDiscoveryProof": "headReceiptDigest", "verifyStateProof": "refusedByOldAddress",
				}[name]; uncovered != "" {
					delete(out["facts"].(map[string]any), uncovered)
					want := maps.Clone(unaltered["facts"].(map[string]any))
					delete(want, uncovered)
					if !reflect.DeepEqual(out["facts"], want) {
						t.Fatalf("%s: bit %d changes a signed fact", name, bit)
					}
				} else if !reflect.DeepEqual(out, unaltered) {
					t.Fatalf("%s: bit %d of %s changes the answer and passes", name, bit, field)
				}
			}
			want := map[int]bool{}
			switch {
			case name == "verifyDiscoveryProof" && field == "payload":
				for index := len(raw) - 32; index < len(raw); index++ {
					want[index] = true
				}
			case name == "verifyStateProof" && field == "witness":
				want[276] = true
			}
			if !reflect.DeepEqual(open, want) {
				t.Errorf("%s: bytes of %s that can change: %v, want %v", name, field, open, want)
			}
		}
	}
}

// TestLeafCountIsNotCovered keeps the page honest: the count of receipts in the
// proof can be changed to another count of the same depth.
func TestLeafCountIsNotCovered(t *testing.T) {
	request := goodRequest(t, "verifyReceiptInclusion")
	_, want, _ := call(t, "verifyReceiptInclusion", request, testNow)
	proof, _ := hex.DecodeString(request["proof"].(string))
	if proof[11] != 3 {
		t.Fatalf("the example has %d receipts, want 3", proof[11])
	}
	proof[11] = 4
	request["proof"] = hex.EncodeToString(proof)
	code, out, _ := call(t, "verifyReceiptInclusion", request, testNow)
	if code != exitValid || !reflect.DeepEqual(out, want) {
		t.Errorf("code %d, %v", code, out)
	}
}

// TestReceiptAndHeaderVersionMustBeEqual signs a batch of one receipt with a
// test key, for every pair of the two protocol versions.
func TestReceiptAndHeaderVersionMustBeEqual(t *testing.T) {
	seed := sha256.Sum256([]byte("old-proofs test key"))
	private := ed25519.NewKeyFromSeed(seed[:])
	sign := func(digest [32]byte) []byte { return ed25519.Sign(private, digest[:]) }
	good := goodRequest(t, "verifyReceiptInclusion")
	part := func(field string) []byte {
		raw, err := hex.DecodeString(good[field].(string))
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	exampleHeader, err := codec.DecodeBatchHeader(part("batchHeader"))
	if err != nil {
		t.Fatal(err)
	}
	rootAt := bytes.Index(part("batchHeader"), exampleHeader.ReceiptMerkleRoot[:])
	versions := []uint16{codec.OccupancyProtocolVersion, codec.StateCommitmentProtocolVersion}
	for _, receiptVersion := range versions {
		for _, headerVersion := range versions {
			receipt, header := part("receipt"), part("batchHeader")
			binary.BigEndian.PutUint16(receipt, receiptVersion)
			binary.BigEndian.PutUint16(receipt[4:], receiptVersion)
			decoded, err := codec.DecodeReceipt(receipt)
			if err != nil {
				t.Fatal(err)
			}
			copy(receipt[len(receipt)-ed25519.SignatureSize:], sign(decoded.Digest()))
			binary.BigEndian.PutUint16(header, headerVersion)
			binary.BigEndian.PutUint16(header[6:], headerVersion)
			root := codec.MerkleLeafHash(receipt)
			copy(header[rootAt:], root[:])
			request := maps.Clone(good)
			request["receipt"] = hex.EncodeToString(receipt)
			request["batchHeader"] = hex.EncodeToString(header)
			request["headerSignature"] = hex.EncodeToString(sign(codec.BatchHeaderDigest(header)))
			request["sequencerPublicKey"] = hex.EncodeToString(private.Public().(ed25519.PublicKey))
			request["proof"] = hex.EncodeToString(part("proof")[:4]) + "00000000" + "00000001" + "00" + "00000000"
			code, out, stderr := call(t, "verifyReceiptInclusion", request, testNow)
			if receiptVersion == headerVersion {
				if code != exitValid {
					t.Errorf("version %d in both: code %d, %v %s", receiptVersion, code, out, stderr)
				}
			} else if code != exitRefused || out["reason"] != errReceiptVersion.Error() {
				t.Errorf("receipt %d, header %d: code %d, %v %s", receiptVersion, headerVersion, code, out, stderr)
			}
		}
	}
}

// TestStateProofTellsWhatTheOldAddressRefused uses the shared vectors and the
// proofs recorded from a native host with 11 modules.
func TestStateProofTellsWhatTheOldAddressRefused(t *testing.T) {
	refused := func(label string, request map[string]any) any {
		t.Helper()
		code, out, stderr := call(t, "verifyStateProof", request, testNow)
		if code != exitValid {
			t.Fatalf("%s: code %d, %v %s", label, code, out, stderr)
		}
		return out["facts"].(map[string]any)["refusedByOldAddress"]
	}
	for _, v := range vectorsOf(t, "verifyStateProof") {
		if v.Valid {
			want := v.Name == "valid-module-tree-width-11"
			if got := refused(v.Name, requestOf(t, "verifyStateProof", v)); got != want {
				t.Errorf("%s: refusedByOldAddress is %v, want %v", v.Name, got, want)
			}
		}
	}
	raw, err := os.ReadFile("../../layerxproof/verify/testdata/native_host_recovery.json")
	if err != nil {
		t.Fatal(err)
	}
	type state struct {
		Root     string
		Accounts []struct{ Name, Proof string }
	}
	var host struct{ Before, After state }
	if err := json.Unmarshal(raw, &host); err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, s := range []state{host.Before, host.After} {
		for _, account := range s.Accounts {
			count++
			if got := refused(account.Name, map[string]any{"witness": account.Proof, "stateRoot": s.Root}); got != true {
				t.Errorf("%s: refusedByOldAddress is %v", account.Name, got)
			}
		}
	}
	if count == 0 {
		t.Error("no recorded proofs")
	}
}

func TestRawBytesClaimNoDomain(t *testing.T) {
	seen := map[bool]int{}
	for _, v := range vectorsOf(t, "verifyEd25519") {
		if !v.Valid {
			continue
		}
		_, out, _ := call(t, "verifyEd25519", requestOf(t, "verifyEd25519", v), testNow)
		facts, _ := out["facts"].(map[string]any)
		raw := fact(facts, "domain") == "255"
		seen[raw]++
		if raw != (facts["domainTag"] == "none") || raw != (out["proves"] == rawProves) ||
			raw != (out["doesNotProve"] == rawDoesNotProve) || raw != (facts["digest"] == nil) {
			t.Errorf("%s: %v", v.Name, out)
		}
		if raw && fact(facts, "messageBytes") != strconv.Itoa(len(v.Fields["message"])/2) {
			t.Errorf("%s: messageBytes is %v", v.Name, facts["messageBytes"])
		}
	}
	if seen[true] == 0 || seen[false] == 0 {
		t.Errorf("examples seen: %v", seen)
	}
}

func TestExamplesPass(t *testing.T) {
	for _, name := range names() {
		var stdout, stderr bytes.Buffer
		if code := run([]string{name, "examples/" + name + ".json"}, nil, &stdout, &stderr, testNow); code != exitValid {
			t.Errorf("%s: code %d, %s%s", name, code, stdout.String(), stderr.String())
		}
	}
}

func TestAlteredNumbersAreRefused(t *testing.T) {
	for _, tc := range []struct{ name, field, value string }{
		{"verifyEd25519", "domain", "3"},
		{"verifyEd25519", "domain", "255"},
		{"verifyReceiptInclusion", "firstBatchNumber", "8"},
		{"verifyReceiptInclusion", "lastBatchNumber", "6"},
		{"verifyDiscoveryProof", "stalenessMs", "0"},
		{"verifyDiscoveryProof", "stalenessMs", "29999"},
	} {
		request := goodRequest(t, tc.name)
		request[tc.field] = tc.value
		if code, out, stderr := call(t, tc.name, request, testNow); code != exitRefused {
			t.Errorf("%s with %s %s: code %d, %v %s", tc.name, tc.field, tc.value, code, out, stderr)
		}
	}
}

func TestDiscoveryTellsExpiryAndTheUnsignedField(t *testing.T) {
	request := goodRequest(t, "verifyDiscoveryProof")
	for _, tc := range []struct {
		now     int64
		expired bool
	}{{1758000030000, false}, {1758000030001, true}} {
		_, out, _ := call(t, "verifyDiscoveryProof", request, time.UnixMilli(tc.now))
		facts := out["facts"].(map[string]any)
		if facts["expired"] != tc.expired {
			t.Errorf("at %d expired is %v", tc.now, facts["expired"])
		}
		if list, _ := facts["notSigned"].([]any); len(list) != 1 || list[0] != "headReceiptDigest" {
			t.Errorf("notSigned is %v", facts["notSigned"])
		}
	}
}

func TestARequestThatCannotBeCheckedIsNotAVerdict(t *testing.T) {
	good := goodRequest(t, "verifyEd25519")
	with := func(field string, value any) string {
		request := maps.Clone(good)
		if value == nil {
			delete(request, field)
		} else {
			request[field] = value
		}
		raw, _ := json.Marshal(request)
		return string(raw)
	}
	plain := with("domain", "2")
	for label, raw := range map[string]string{
		"empty":             "",
		"list":              "[]",
		"cut":               plain[:len(plain)-1],
		"more after it":     plain + "{}",
		"field twice":       `{"domain":"2",` + plain[1:],
		"unknown field":     with("extra", "1"),
		"missing field":     with("message", nil),
		"not hex":           with("message", "zz"),
		"hex as number":     with("message", 12),
		"short key":         with("publicKey", "00"),
		"short signature":   with("signature", "00"),
		"domain 20":         with("domain", 20),
		"domain 256":        with("domain", 256),
		"negative domain":   with("domain", -1),
		"fractional domain": with("domain", 2.5),
	} {
		if code, _, stderr := callRaw(t, "verifyEd25519", raw, testNow); code != exitInput || stderr == "" {
			t.Errorf("%s: code %d, %q", label, code, stderr)
		}
	}
	if code := run([]string{"verifyNothing", "-"}, strings.NewReader(plain), &bytes.Buffer{}, &bytes.Buffer{}, testNow); code != exitInput {
		t.Errorf("unknown name: code %d", code)
	}
}

func TestMessageBound(t *testing.T) {
	request := goodRequest(t, "verifyEd25519")
	request["message"] = strings.Repeat("00", 1<<20+1)
	code, out, _ := call(t, "verifyEd25519", request, testNow)
	if code != exitRefused || out["reason"] != errMessageTooLong.Error() {
		t.Errorf("code %d, %v", code, out)
	}
}
