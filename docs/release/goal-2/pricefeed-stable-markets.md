# Stable index market proposal

Status: draft, unsubmitted. The owner decides whether to submit the proposal.
The companion JSON is an append proposal, not a ready-to-broadcast transaction.
It assigns USDC, USDT and USDL ids 18, 19 and 20, respectively, against the
frozen count of 18 existing markets. Prices have 18 decimals and follow the
observed index; none is fixed at par.

`MsgSetParams` replaces the entire parameter set. Before preparing a governance
message, the owner must confirm the current market count, retain all existing
markets and every other current parameter, then append these three records.
The authority, deposit, proposal metadata and submission decision remain with
the owner. If any id is occupied, reconcile the proposal and token registry
bindings before approval. No transaction is submitted by these files.

The sidecar template includes the three markets and optional `stream` settings.
Set `stream.url` to the gateway's WSS `/ws` endpoint. Omitting the section keeps
REST-only operation. REST polling remains on the 1000 ms round cadence; the
round selects the newest fresh timestamp, preferring the stream on a tie.
Stream observations expire after 1500 ms by default and retain the REST maximum
age as an upper bound. Invalid prices, wrong symbols and future timestamps are
refused. Disconnects and sequence gaps discard stream state and reconnect with
bounded exponential backoff. Subscription snapshots establish new sequences.

Gateway interface assumptions: the public topic protocol uses
`{"event":"subscribe","topic":"USDT@index"}` (one topic per configured symbol).
Data envelopes carry `topic`, `snapshotId`, `seq`, optional `snapshot: true`,
and `data`. The data object uses the REST ticker fields `symbol`, `index_price`,
`mark_price` and `updated_at`; both prices must be positive JSON numbers.
Stable response symbols are `INDEX_USDC_USD`, `INDEX_USDT_USD` and
`INDEX_USDL_USD`; perpetual response symbols remain `PERP_<SYMBOL>_USDC`.
The pack does not specify the index topic or stable ticker spelling. These
assumptions must be confirmed with the gateway owner before enabling streaming;
unsupported topics fail closed and leave the REST fallback in service.
