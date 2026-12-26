# @sidioralabs/paxeer-names-cli

Use Node 22 or later on Paxeer chain 125. The CLI defaults to the native
service at `0x0000000000000000000000000000000000001028`. Other resolver
targets are refused.

## Quickstart

For a first try use `https://api-mainnet-beta.paxeer.network` for proofs
and `https://api5.mainnet-beta.paxeer.network` for headers. Sidiora runs
both. For independent verification use your own node or another operator
for one of them. See [public RPCs](https://docs.paxeer.app/reference/public-rpc).
Enter the two URLs at the prompts. The first must support Paxeer proofs.

```sh
read -r -p 'Proof RPC URL: ' NAMES_RPC_URL
read -r -p 'Header RPC URL: ' NAMES_HEADER_RPC_URL
export NAMES_RPC_URL NAMES_HEADER_RPC_URL
npm install @sidioralabs/paxeer-names-cli@0.2.3
npx --no-install paxnames inspect --name example.pax --rpc "$NAMES_RPC_URL" --header-rpc "$NAMES_HEADER_RPC_URL"
```

Replace `example.pax` with your name. The packaged example also accepts
these environment variables.

```sh
sh node_modules/@sidioralabs/paxeer-names-cli/examples/quickstart.sh example.pax
```

Inspect, verify and publish require exactly one of `--header-rpc`
(`NAMES_HEADER_RPC_URL`) and `--consensus-rpc` (`NAMES_CONSENSUS_RPC_URL`).
Unset the other variable before switching modes. The default consensus
ID is `hyperpax_125-1`. Set `NAMES_CHAIN_ID` from trusted network settings
to override it. Registration only needs the proof RPC.

## Choose a header source

* **A second EVM RPC** (`evmHeaders`) supplies the tip, state root and block
  time. Paxeer's EVM block at height h carries the consensus application
  hash and Unix time for that header. The kit checks the EVM chain ID
  (125 by default). EVM RPC does not attest the consensus chain ID or
  validator signatures. You trust the header operator for current headers
  and assume the two operators do not lie together. Two addresses run by
  one operator still mean one operator.
* **Your own consensus node** (`tendermintHeaders`) serves `/commit`.
  The kit checks the consensus chain ID and trusts the node's headers.
* **A pinned validator set** (`verifiedTendermintHeaders` in the library)
  checks the header hash and signatures representing more than two thirds
  of the pinned voting power. Supply a current set independently. A valid
  old commit can be replayed.

The proof covers native storage at height h. Header h + 1 commits that
state and header h gives the time used for expiry. Compare `provenTime`
with a trusted clock before using a site. Different origins are required
even on loopback. Different paths on the same origin do not count.

Use `--allow-same-origin` only for your own trusted node. The CLI supports
the two RPC modes. For pinned validators use the library. With your own
local consensus RPC and neither header variable set, run

```sh
npx --no-install paxnames inspect --name example.pax --rpc http://127.0.0.1:8545 --consensus-rpc http://127.0.0.1:26657
```

Inspect prints the proven height, Unix block time, owner, expiry,
end including grace, liveness, resolver and site, or a reason for no site.
Check `provenTime` against a trusted clock. A stalled chain can show old data.

Progress goes to stderr. If a proof takes more than a second, the kit
requests a second whole proof and uses the first fully verified result.
If one request loses its connection or gets an HTTP error, the kit waits
for the other open request to finish verification. That request retains
its normal proof and rate-limit retries. A transport error with no other
request open ends the read.
Inspect, verify and publish check up to five fresh proofs when a node
returns inconsistent data or a storage proof query fails with code 26.
The kit checks the header tip before and after the proof so a slow
response can still match a committed header. If all five tries fail,
try again or use another node.
If the node limits proofs for a minute, try again or use another RPC.
For writes, a node that serves pending counts only through a sequencer
uses the latest confirmed nonce instead. Avoid concurrent writes from
the same account on that endpoint.

**Limit of 0.1.0.** A proof of the last digest can outlive a name. A
subname can retain its stale digest indefinitely after a sale or a new
registration. Version 0.2.3 checks expiry plus grace, all parent links and
versions, and a native or unset resolver at one height before using a site.
Only 0.1.0 supports the October contracts.

## Verify and publish

```sh
npx --no-install paxnames verify --name example.pax --rpc "$NAMES_RPC_URL" --bucket-url "$NAMES_BUCKET_BASE_URL"
```

Export the two RPC variables and public bucket URL first. Verification checks
the manifest and objects against their hashes. Mismatches exit 1. For publish,
set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (optional AWS_SESSION_TOKEN).
Keep credentials and the signing key outside the site directory. The key file
must be a regular mode 0600 file containing one 0x-prefixed private key.

```sh
npx --no-install paxnames publish --name example.pax --rpc "$NAMES_RPC_URL" \
  --bucket-url "$NAMES_BUCKET_BASE_URL" --dir ./site --s3-endpoint "$S3_ENDPOINT" \
  --s3-bucket "$S3_BUCKET" --region "$AWS_REGION" --key-file "$SIGNING_FILE"
```

This writes objects and sends a transaction. Use the owner or a records
operator. Token approval alone cannot publish. Before uploading, the CLI
checks expiry, owner or records permission, pause and freeze, and simulates
the site update. Resolution continues in grace, but publishing stops at expiry.

## Register a reserved label for its owner

Only the account returned by `governance()` can register a reserved label.
Set SIGNING_FILE for that account and RECIPIENT to the intended owner address.
The following command submits a commitment and then a paid registration.
It needs only the EVM RPC. It announces the reserved registration before
signing even though `available` is false. Do not interrupt the wait between
transactions. The commitment secret is held in memory.

```sh
npx --no-install paxnames register --name support.pax --rpc "$NAMES_RPC_URL" \
  --owner "$RECIPIENT" --duration 31536000 --key-file "$SIGNING_FILE"
```

Omit `--owner` for the signer's own name. Duration defaults to 365 days in
seconds. The CLI reads term limits, rent, balance and commitment ages. It
budgets gas for both calls before committing and requests no reverse record.
A reserved name must be past grace or unregistered. A name whose grace ends
during a pause can be taken afterwards. Governance can use `setReserved`
during the pause and register it again for its owner afterwards.

For development build `sdk/names` first. Run `pnpm install` and `pnpm test`
here. Errors exit 1 with a redacted diagnostic.

Apache-2.0. See LICENSE and NOTICE.
