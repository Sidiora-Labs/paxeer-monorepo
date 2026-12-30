# Old proof checks

The address `0x0000000000000000000000000000000000001012` (`layerxVerify`) used to
check signatures, receipts, state proofs and program attestations for contracts.
It is retired and refuses every call. This command gives the same five answers on
your own machine. It asks no network, holds no key and changes nothing.

A contract cannot call it. If a contract needs the answer, someone has to run the
check outside and the contract has to trust them.

## Use

Run it from the repository root:

```sh
go run ./tools/old-proofs verifyReceipt tools/old-proofs/examples/verifyReceipt.json
```

The request is one JSON object with the parameter names of the old call. Bytes are
hex, with or without `0x`. Numbers can be JSON numbers or decimal strings; use
strings for large ones. `-` instead of a file reads standard input. There is a
passing request for each name in [examples/](examples/), signed with test keys.

| Exit code | Meaning |
| --- | --- |
| 0 | The evidence passed. The answer has `valid: true` and the facts. |
| 3 | The evidence was checked and refused. The answer has `valid: false` and a reason, and no facts. |
| 2 | Nothing was checked: a field is missing, unknown, given twice or has the wrong form. |

`go run` reports every failure as exit code 1. To use the codes in a script, build
the command first: `go build -o old-proofs ./tools/old-proofs`.

## What each check proves

Every check trusts what you put in. If the key or the state root comes from the
person who sent you the evidence, a pass proves nothing. Get it another way.

| Name | You give | A pass proves | It does not prove |
| --- | --- | --- | --- |
| `verifyEd25519` | `publicKey`, `domain`, `message`, `signature` | `domain` 0 to 19: the holder of the key signed exactly this message under that domain's tag. `domain` 255: the holder signed exactly these raw bytes, with no domain tag. The answer then says `domainTag: "none"`. | Who holds the key, when it was signed, or that the network accepted the message. With 255 also not what the bytes were signed for. |
| `verifyReceipt` | `receipt`, `sequencerPublicKey` | The receipt is well formed and the holder of the key signed exactly these facts. | That the key is the network's, that the receipt is in a batch, or that a block was committed. The receipt can report a failed action: read `resultCode`. |
| `verifyReceiptInclusion` | `receipt`, `proof`, `batchHeader`, `headerSignature`, `sequencerId`, `sequencerPublicKey`, `firstBatchNumber`, `lastBatchNumber` | All of `verifyReceipt`, and the receipt is in the batch whose header the same key signed, inside your range of batch numbers. Receipt and header have the same protocol version. | That your key, ID and range are right, that no second batch was signed for the same number, or that a block was committed. |
| `verifyStateProof` | `witness`, `stateRoot` | The key had exactly this value in the state that `stateRoot` stands for. | That the root ever belonged to the network, which block it is from, or that the value is the same today. |
| `verifyDiscoveryProof` | `payload`, `proofMaterial`, `programId`, `stalenessMs`, `sequencerPublicKey` | The holder of the key signed that the program was active with this version, code hash and state root, for a window of exactly `stalenessMs`. | That it is still in time: `expired` compares `validThrough` with your computer's clock and does not change `valid`. |

Three values in the evidence are covered by no signature or root, so someone can
change them and the check still passes:

- `headReceiptDigest` in a program attestation. The answer lists it in `notSigned`.
- The number of receipts in the proof of `verifyReceiptInclusion`. The answer does
  not show it.
- The tree sizes in the witness of `verifyStateProof`. The answer does not show
  them, but `refusedByOldAddress` depends on one of them. Key, value and module are
  covered.

## Differences from the old address

- The answer to a bad signature in `verifyEd25519` is exit code 3. The old call
  returned `false`.
- `verifyStateProof` also accepts proofs the old address refused. It knew modules
  0 to 9 in a tree of 9 or 10 modules; this command knows modules 0 to 11 in a tree
  of 9 to 12, as the network has now. `refusedByOldAddress` is `true` for such a
  proof.
- `domain`, `domainTag`, `messageBytes`, `expired`, `notSigned` and
  `refusedByOldAddress` are new in the answers.
- The answer is not evidence for anyone else. Give them the request, so they can
  run the check themselves.

## Tests

```sh
go test ./tools/old-proofs
```

The tests run all shared vectors in
[layerxproof/testdata/vectors.json](../../layerxproof/testdata/vectors.json), whose
verdicts come from the Rust verifier. They also change every single bit of the
bytes in one good example for each name and expect a refusal everywhere except in
the places named above.
