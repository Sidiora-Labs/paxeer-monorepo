# @sidioralabs/paxeer-names

Use this ESM library to derive Paxeer name nodes, prepare site manifests and verify resolver storage proofs. It targets Paxeer v7.2.0 on chain 125 and requires Node 22 or later.

    npm install @sidioralabs/paxeer-names

Save as `quickstart.mjs` and run `node quickstart.mjs`. This checks the public RPC listed in `docs/readme/PUBLIC-RPC.md`, then derives the resolver storage slot locally. It makes no claim about registration.

```js
import { namehash, contenthashSlot } from '@sidioralabs/paxeer-names'
const response = await fetch('https://api-mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', method: 'eth_chainId', params: [], id: 1 }),
  signal: AbortSignal.timeout(15000)
})
const { result } = await response.json()
if (!response.ok || result !== '0x7d') throw new Error('Expected Paxeer chain 125')
console.log(Number(result), contenthashSlot(namehash('example.pax')))
```

| Call | Result |
| --- | --- |
| `normalize`, `labelhash`, `namehash` | Validate and lowercase a name, hash one label or derive the complete node. |
| `canonicalManifest`, `parseManifest`, `manifestDigest` | Serialize, validate or hash a site manifest. |
| `encodeContenthash`, `decodeContenthash` | Wrap a digest with the Paxeer tag or recover it. Unknown encodings return null. |
| `contenthashSlot`, `resolveContent` | Derive a slot or request and verify a record using a supplied resolver and header source. |
| `verifyStorageProof`, `verifyStorageAbsence` | Check membership or absence against an application hash. |
| `headerHash`, `validatorSetHash`, `voteSignBytes`, `verifyCommit` | Compute consensus inputs and check commit signatures. |
| `tendermintHeaders`, `verifiedTendermintHeaders` | Read headers from a trusted endpoint or verify them with a trusted validator set. |

Catch invalid input errors and rejected RPC promises. Proof and header checks can throw `ProofError` and `HeaderError`. Choose your trust source independently of the server returning a proof.

Apache-2.0. See LICENSE and NOTICE.
