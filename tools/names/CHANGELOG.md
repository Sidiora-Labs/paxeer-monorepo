# 0.2.3

Accept `--header-rpc` or `NAMES_HEADER_RPC_URL` for inspect, verify and publish.
Require separate RPC origins unless explicitly using a trusted node.
Wait for lagging EVM headers within the read deadline. Preserve proof and
rate-limit retries when a concurrent request loses its connection.

Use the 0.2.3 kit to retry slow or refused whole proofs in inspect, verify and publish.

# 0.2.2

Use the 0.2.2 kit for inspect, verify and publish. Slow proofs can match
newer committed headers. A storage proof query failure with code 26 now
counts toward the five proof tries.

# 0.2.1

Use the 0.2.1 kit for inspect, verify and publish. If proof verification
fails after several tries, suggest trying again or using another node.
Keep the existing header and chain mismatch messages.

# 0.2.0

Use the 0.2.0 liveness proof for inspect, verify and publish. Require a
consensus RPC and check the configured chain ID. Report proof limits and support nodes that serve pending nonces only through a sequencer. Simulate publication from the owner or records operator
before upload. Support reserved registration for governance.

Version 0.1.0 proved a digest only. It could outlive expiry and a subname
could retain the previous site indefinitely after a sale or re-registration.

# 0.1.0

Ship the paxnames executable with inspect, verify and publish commands.
