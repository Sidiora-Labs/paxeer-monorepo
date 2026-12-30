package main

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/layerxproof/codec"
	"github.com/Sidiora-Labs/Paxeer-X-Network/layerxproof/verify"
)

// rawMessageDomain checks the message bytes as given, without a domain tag.
const rawMessageDomain = 255

var (
	errHeaderVersion     = errors.New("batch header: unsupported protocol version")
	errBatchRange        = errors.New("batch header: batch number is outside the range you trust")
	errSequencerID       = errors.New("batch header: signed by another sequencer than the one you named")
	errHeaderSignature   = errors.New("batch header: the signature does not match")
	errReceiptVersion    = errors.New("receipt: its protocol version is not the one of the batch header")
	errSequenceRange     = errors.New("receipt: its sequence number is outside the batch")
	errDiscoveryRequest  = errors.New("attestation: programId and stalenessMs must not be zero")
	errDiscoveryProgram  = errors.New("attestation: it is about another program")
	errDiscoveryWindow   = errors.New("attestation: its validity window is not stalenessMs")
	errDiscoveryKey      = errors.New("attestation: signed with another key than the one you trust")
	errDiscoverySigned   = errors.New("attestation: the signature does not match")
	errMessageTooLong    = errors.New("message is longer than 1 MiB")
	errSignatureNotEqual = errors.New("the signature does not match")
)

// inputError marks a request that could not be checked at all, as opposed to
// evidence that was checked and refused.
type inputError struct{ text string }

func (e inputError) Error() string { return e.text }

func badInput(format string, args ...any) error {
	return inputError{fmt.Sprintf(format, args...)}
}

// check is one old name: the fields it reads, what a pass means and the work.
type check struct {
	fields       []string
	proves       string
	doesNotProve string
	run          func(*input) (map[string]any, error)
}

// What a pass of verifyEd25519 means for rawMessageDomain.
const (
	rawProves       = "The holder of publicKey signed exactly these raw bytes. They carry no domain tag."
	rawDoesNotProve = "What the bytes were signed for: without a domain tag the same signature fits every use of the same bytes. Nor who holds the key, when it was signed, or that the network accepted the message."
)

var checks = map[string]check{
	"verifyEd25519": {
		fields:       []string{"publicKey", "domain", "message", "signature"},
		proves:       "The holder of publicKey signed exactly this message under the tag of exactly this domain.",
		doesNotProve: "Who holds the key, when it was signed, or that the network accepted the message.",
		run:          runEd25519,
	},
	"verifyReceipt": {
		fields:       []string{"receipt", "sequencerPublicKey"},
		proves:       "The receipt is well formed and the holder of sequencerPublicKey signed exactly these facts.",
		doesNotProve: "That the key belongs to the network's sequencer, that the receipt is in a batch, or that a block was committed. A signed receipt can also report a failed action: read resultCode.",
		run:          runReceipt,
	},
	"verifyReceiptInclusion": {
		fields: []string{"receipt", "proof", "batchHeader", "headerSignature", "sequencerId",
			"sequencerPublicKey", "firstBatchNumber", "lastBatchNumber"},
		proves:       "All of verifyReceipt, and the receipt is in the batch whose header the same key signed, with a batch number in the range you gave.",
		doesNotProve: "That the key, the sequencer ID and the range are the right ones, that this is the only batch signed for that number, or that a block was committed. The number of receipts written in the proof is not covered.",
		run:          runReceiptInclusion,
	},
	"verifyStateProof": {
		fields:       []string{"witness", "stateRoot"},
		proves:       "The key had exactly this value in the state that stateRoot stands for.",
		doesNotProve: "That stateRoot was ever a root of the network, which block it belongs to, or that the value is still the same today. The tree sizes written in the witness are not covered, and refusedByOldAddress depends on one of them.",
		run:          runStateProof,
	},
	"verifyDiscoveryProof": {
		fields:       []string{"payload", "proofMaterial", "programId", "stalenessMs", "sequencerPublicKey"},
		proves:       "The holder of sequencerPublicKey signed that this program was active with this version, code hash and state root, for a validity window of exactly stalenessMs.",
		doesNotProve: "That the attestation is still in time (read expired), that the key is the network's, or anything about headReceiptDigest: the signature does not cover that field.",
		run:          runDiscoveryProof,
	},
}

func names() []string {
	out := make([]string, 0, len(checks))
	for name := range checks {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}

// input reads the named fields of one request and keeps the first mistake.
type input struct {
	fields map[string]any
	now    time.Time
	err    error
}

func (in *input) fail(format string, args ...any) {
	if in.err == nil {
		in.err = badInput(format, args...)
	}
}

func (in *input) bytes(name string) []byte {
	text, ok := in.fields[name].(string)
	if !ok {
		in.fail("%s must be a hex string", name)
		return nil
	}
	raw, err := hex.DecodeString(strings.TrimPrefix(text, "0x"))
	if err != nil {
		in.fail("%s is not hex", name)
	}
	return raw
}

func (in *input) bytes32(name string) (out [32]byte) {
	raw := in.bytes(name)
	if in.err == nil && len(raw) != len(out) {
		in.fail("%s must be 32 bytes, it is %d", name, len(raw))
	}
	copy(out[:], raw)
	return out
}

func (in *input) signature(name string) (out [64]byte) {
	raw := in.bytes(name)
	if in.err == nil && len(raw) != len(out) {
		in.fail("%s must be 64 bytes, it is %d", name, len(raw))
	}
	copy(out[:], raw)
	return out
}

func (in *input) number(name string) uint64 {
	var text string
	switch value := in.fields[name].(type) {
	case string:
		text = value
	case json.Number:
		text = value.String()
	}
	out, err := strconv.ParseUint(text, 10, 64)
	if err != nil {
		in.fail("%s must be a whole number from 0 to 18446744073709551615", name)
	}
	return out
}

func hexText(raw []byte) string { return "0x" + hex.EncodeToString(raw) }

func numberText(value uint64) string { return strconv.FormatUint(value, 10) }

func runEd25519(in *input) (map[string]any, error) {
	publicKey := in.bytes32("publicKey")
	domain := in.number("domain")
	message := in.bytes("message")
	signature := in.signature("signature")
	if domain > uint64(codec.DomainGuarantorAttestation) && domain != rawMessageDomain {
		in.fail("domain must be 0 to %d, or %d for the message as it is", codec.DomainGuarantorAttestation, rawMessageDomain)
	}
	if in.err != nil {
		return nil, in.err
	}
	if len(message) > codec.MaxMessageBytes {
		return nil, errMessageTooLong
	}
	if domain == rawMessageDomain {
		if verify.Ed25519(publicKey, signature, message) != nil {
			return nil, errSignatureNotEqual
		}
		return map[string]any{"domain": domain, "domainTag": "none", "messageBytes": len(message)}, nil
	}
	digest, err := codec.DomainHash(codec.Domain(domain), message)
	if err != nil {
		return nil, err
	}
	if verify.Ed25519Digest(publicKey, signature, digest) != nil {
		return nil, errSignatureNotEqual
	}
	return map[string]any{"domain": domain, "digest": hexText(digest[:])}, nil
}

func receiptFacts(verified *verify.VerifiedReceipt) map[string]any {
	receipt := verified.Receipt
	amount := receipt.Amount.Bytes()
	return map[string]any{
		"receiptDigest":      hexText(verified.Digest[:]),
		"activityId":         hexText(receipt.ActivityID[:]),
		"globalSequence":     numberText(receipt.GlobalSequence),
		"resultCode":         receipt.ResultCode,
		"moduleId":           receipt.ModuleID,
		"operation":          receipt.Operation,
		"asset":              hexText(receipt.Asset[:]),
		"amount":             new(big.Int).SetBytes(amount[:]).String(),
		"from":               hexText(receipt.From[:]),
		"to":                 hexText(receipt.To[:]),
		"previousStateRoot":  hexText(receipt.PreviousStateRoot[:]),
		"resultingStateRoot": hexText(receipt.ResultingStateRoot[:]),
		"timestamp":          numberText(receipt.Timestamp),
	}
}

func runReceipt(in *input) (map[string]any, error) {
	receipt := in.bytes("receipt")
	key := in.bytes32("sequencerPublicKey")
	if in.err != nil {
		return nil, in.err
	}
	verified, err := verify.ReceiptSignature(receipt, key)
	if err != nil {
		return nil, err
	}
	return receiptFacts(verified), nil
}

func runReceiptInclusion(in *input) (map[string]any, error) {
	receiptBytes := in.bytes("receipt")
	proofBytes := in.bytes("proof")
	headerBytes := in.bytes("batchHeader")
	headerSignature := in.signature("headerSignature")
	sequencerID := in.bytes32("sequencerId")
	key := in.bytes32("sequencerPublicKey")
	first := in.number("firstBatchNumber")
	last := in.number("lastBatchNumber")
	if in.err == nil && first > last {
		in.fail("firstBatchNumber is above lastBatchNumber")
	}
	if in.err != nil {
		return nil, in.err
	}

	header, err := codec.DecodeBatchHeader(headerBytes)
	if err != nil {
		return nil, fmt.Errorf("batch header: %w", err)
	}
	if !codec.ProtocolVersionUsesOccupancy(header.ProtocolVersion) {
		return nil, errHeaderVersion
	}
	if header.BatchNumber < first || header.BatchNumber > last {
		return nil, errBatchRange
	}
	if header.SequencerID != sequencerID {
		return nil, errSequencerID
	}
	headerDigest := codec.BatchHeaderDigest(headerBytes)
	if verify.Ed25519Digest(key, headerSignature, headerDigest) != nil {
		return nil, errHeaderSignature
	}
	proof, err := codec.DecodeMerkleProof(proofBytes)
	if err != nil {
		return nil, fmt.Errorf("proof: %w", err)
	}
	verified, err := verify.ReceiptAtRoot(receiptBytes, proof, header.ReceiptMerkleRoot, key)
	if err != nil {
		return nil, err
	}
	if verified.Receipt.ProtocolVersion != header.ProtocolVersion {
		return nil, errReceiptVersion
	}
	if sequence := verified.Receipt.GlobalSequence; sequence < header.FirstSequence || sequence > header.LastSequence {
		return nil, errSequenceRange
	}
	return map[string]any{
		"receipt": receiptFacts(verified),
		"batch": map[string]any{
			"headerDigest":       hexText(headerDigest[:]),
			"networkId":          header.NetworkID,
			"epoch":              numberText(header.Epoch),
			"batchNumber":        numberText(header.BatchNumber),
			"firstSequence":      numberText(header.FirstSequence),
			"lastSequence":       numberText(header.LastSequence),
			"previousStateRoot":  hexText(header.PreviousStateRoot[:]),
			"resultingStateRoot": hexText(header.ResultingStateRoot[:]),
			"receiptRoot":        hexText(header.ReceiptMerkleRoot[:]),
			"sequencerId":        hexText(header.SequencerID[:]),
			"timestampMs":        numberText(header.TimestampMs),
		},
	}, nil
}

// The retired address knew modules 0 to 9 in a tree of 9 or 10 modules and
// refused every other state proof. The network has more modules now.
const (
	oldMaxStateModuleID = 9
	oldMinStateModules  = 9
	oldMaxStateModules  = 10
)

func runStateProof(in *input) (map[string]any, error) {
	witnessBytes := in.bytes("witness")
	stateRoot := in.bytes32("stateRoot")
	if in.err != nil {
		return nil, in.err
	}
	witness, err := verify.StateProof(witnessBytes, stateRoot)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"moduleId": witness.ModuleID,
		"key":      hexText(witness.Key),
		"value":    hexText(witness.Value),
		"refusedByOldAddress": witness.ModuleID > oldMaxStateModuleID ||
			witness.LeafCountB < oldMinStateModules || witness.LeafCountB > oldMaxStateModules,
	}, nil
}

func runDiscoveryProof(in *input) (map[string]any, error) {
	payload := in.bytes("payload")
	proofMaterial := in.bytes("proofMaterial")
	programID := in.bytes32("programId")
	staleness := in.number("stalenessMs")
	key := in.bytes32("sequencerPublicKey")
	if in.err != nil {
		return nil, in.err
	}
	if programID == ([32]byte{}) || staleness == 0 {
		return nil, errDiscoveryRequest
	}
	attestation, err := codec.DecodeProgramHeadAttestation(payload, proofMaterial)
	if err != nil {
		return nil, err
	}
	head := attestation.Head
	if head.ProgramID != programID {
		return nil, errDiscoveryProgram
	}
	if head.ValidThrough < head.ObservedAt || head.ValidThrough-head.ObservedAt != staleness {
		return nil, errDiscoveryWindow
	}
	if attestation.PublicKey != key {
		return nil, errDiscoveryKey
	}
	digest := head.Digest()
	if verify.Ed25519Digest(key, attestation.Signature, digest) != nil {
		return nil, errDiscoverySigned
	}
	now := in.now.UnixMilli()
	return map[string]any{
		"digest":            hexText(digest[:]),
		"version":           head.Version,
		"codeHash":          hexText(head.CodeHash[:]),
		"abiVersion":        head.AbiVersion,
		"observedSequence":  numberText(head.ObservedSequence),
		"observedAt":        numberText(head.ObservedAt),
		"validThrough":      numberText(head.ValidThrough),
		"expired":           now > 0 && uint64(now) > head.ValidThrough,
		"stateRoot":         hexText(head.StateRoot[:]),
		"headReceiptDigest": hexText(attestation.HeadReceiptDigest[:]),
		"notSigned":         []string{"headReceiptDigest"},
	}, nil
}
