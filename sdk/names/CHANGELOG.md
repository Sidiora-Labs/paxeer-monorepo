# 0.2.3

Read Paxeer headers from an independent EVM RPC with `evmHeaders`.
Require separate RPC origins unless explicitly using a trusted node.
Wait for lagging EVM headers within the read deadline. Preserve proof and
rate-limit retries when a concurrent request loses its connection.

Retry slow or refused whole proofs at the latest state and cancel outstanding work when a fully verified answer arrives.

# 0.2.2

Allow for commits made while a proof is in flight. Keep the original
lower bound and fix the upper bound 12 commits above the higher of the
consensus tips read before and after the proof. Retry storage proof query
failures with code 26 within the existing five tries per batch or slot.

# 0.2.1

Retry inconsistent proofs up to five times in total within the existing
deadline. Discard each failed batch. Keep the same height and app hash
when retrying a single slot. Header failures remain final.

# 0.2.0

Prove native resolver liveness, expiry and parent versions at one height. Request the latest batch first and retry rate-limited proofs at a fixed height. Pin the consensus chain ID and validate IAVL and multistore operation encodings. Add typed resolution reasons, header time support and fixed native slot helpers.

Version 0.1.0 proved a digest only. It could outlive expiry and a subname
could retain the previous site indefinitely after a sale or re-registration.

# 0.1.0

Ship name hashing, manifest and resolver proof helpers with ESM declarations and a read-only example.
