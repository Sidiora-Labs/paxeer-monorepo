# Names storage layout

The names precompile stores all values under account `0x1028` in the EVM
state store. Every variable slot uses
`keccak256("pax.names.v1/" || tag || 0x00 || keys)`, with every key encoded as
one 32-byte word. Values are right aligned in the word.

The digest slot is fixed to `keccak256(node || uint256(0))`.

Fixed proof tags are `node.owner(node)`, `node.resolver(node)`,
`node.version(node)`, `node.parent(node)`, `node.parentVersion(node)`,
`node.depth(node)`, `token.expiry(labelhash)`, and `param.grace()`.
Record tags include `rec.addr(node,version)`, `rec.name(node,version)`, and
`rec.text(node,version,keccak256(key))`. Strings store a length word followed
by 32-byte chunks at `keccak256(lengthSlot || uint256(index))`, and shortening
a string zeroes all old chunks.

Use `Slot(tag, keys...)` for the following words, `DigestSlot(node)` for the
digest, `Child(parent, labelhash)` for a namehash, and `ChunkSlot(base, i)`
for a string chunk (zero based, first byte on the left).

| Tags | Keys in order | Value |
| --- | --- | --- |
| node.owner, node.resolver | node | address |
| node.ttl, node.depth | node | seconds, levels below a name or reverse entry |
| node.label | second-level node | labelhash for the expiry lookup |
| node.parent, node.parentVersion | node | parent namehash, version when linked |
| node.version | node | 1 on creation, incremented on clearing |
| rec.addr, rec.name | node, version | address, string length |
| rec.text | node, version, key hash | string length |
| resolver.frozen | node | boolean independent of the version |
| token.owner, token.approved | labelhash | address |
| token.expiry | labelhash | Unix seconds |
| token.balance | account | token count including unburned expired tokens |
| token.operator, records.operator | owner, operator | boolean |
| controller.enabled | controller | boolean |
| commitment.time, commitment.exists | commitment hash | Unix seconds, boolean |
| param.governance, param.pendingGovernance, param.emergency, param.treasury | none | address |
| param.grace, param.minDuration, param.maxDuration | none | seconds |
| param.minCommitmentAge, param.maxCommitmentAge | none | seconds |
| param.price | tier (3, 4, 5) | wei per 365 days |
| param.reserved | labelhash | boolean |
| param.paused | none | boolean |

The four roots have permanent version zero. A missing non-root version
means the node has never existed. A digest proof alone does not prove
liveness. At the same height, check the chain of parent links, versions,
and parent versions, then the second-level expiry plus grace against the
header time (inclusive). A detached descendant retains its old digest
until remade. The activation block may be traced without the upgrade
step, so a historical trace of that block can omit names.
