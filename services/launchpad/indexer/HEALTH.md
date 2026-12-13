# Indexer health answers

The indexer exposes `/health`, `/health/live`, and `/health/ready`. The first
two paths report process liveness. The platform reads `/health/ready`, which
checks the database, Redis, the event broker connection, lifecycle state, and
the ingestion component. A disconnected broker makes readiness unavailable
until its connection recovers.

The ingestion check is `ok` while this instance holds the canonical lease. An
instance that is waiting for another holder reports `standby` for ingestion
and still answers readiness successfully when the other checks are healthy.
Standby instances do not write batches or report durable-height lag as their
own failure. When the lease becomes available, the instance acquires it and
resumes from the durable canonical watermark.

The lease holder also reports progress. Each pass of the ingestion loop that
ends without a higher durable height counts as a standing pass; a pass that
raises it resets the count. The committed head source keeps the last head it
observed together with the durable height it was observed against. Ingestion
readiness fails when there are 10 or more standing passes while that head is
more than 4 blocks above the durable height. Lag alone never fails readiness:
an instance that is catching up, however far behind, passes the deployment
health check as long as its durable height keeps advancing, and an idle
instance at the head stands on every pass without failing.

`/status` reports `headHeight` (the last observed head), `lagBlocks` (head
minus `lastProcessedBlock`, never below zero), `standingHeightPasses`, and
`historicalPaused` (historical reads paused in favour of live work). The
fields are `null` until a head has been observed or where the instance has no
committed head source; `lagBlocks` is `null` when the watermark cannot be
read. `status` is `degraded` when `lagBlocks` is over 600.

While it catches up, `/status` keeps answering HTTP 200 with the full document.
An instance reading through a long gap is healthy and can stay more than 600
blocks behind for hours; during that time the document says `degraded` and
carries `headHeight` and `lagBlocks`, so readers see how far behind it is
without losing the document. Lag alone never changes the HTTP code: `/status`
answers 503 only for an unavailable component (`status` is `unavailable`,
listed in `unavailableComponents`) or for unhealthy delivery (quarantined rows
or unpublished events older than the delivery lag budget, `status` is
`degraded`). A standing lease holder is reported through
`standingHeightPasses`; whether it is ready is decided by `/health/ready`.

The internal listener also serves `/internal/source-selection` for signed source
selection and `GET /internal/ranking-evidence` for cutoff-bound pause evidence.
The latter accepts `cutoffHeight`, `cutoffTime` (UTC Unix seconds), and `blockHash`.
It returns canonical pool pause states and SHA-256 evidence digests without
self-volume observations. Unknown pools are omitted; an unavailable base or a
cutoff before the base returns 503. Invalid or noncanonical cutoffs return 4xx.

A background worker builds the base from `paused()` calls pinned to a complete
block hash, with 32 concurrent reads, two seconds per read, and a 90-second total
budget. It refreshes event coverage every second with a 30-second budget and
rebuilds the base every 60 seconds. Complete configured emitter coverage uses
stored raw logs; other ranges use one topic-filtered chain log query. Beacon
upgrade events hold affected cutoffs unavailable until the base is rebuilt.
Requests use cached states and one database cutoff check, without per-pool RPC.

## Catching up under a node's rate limit

Public nodes limit requests per client and refuse the excess with HTTP 429
(JSON-RPC -32005 "rate limit exceeded"). The receipt authority's node client
asks a refused request again on its own, after the node's `Retry-After` when
it sends one and otherwise after an exponential backoff with jitter (100 ms
doubling to 2 s). One request waits on refusals for at most
`INDEXER_RPC_THROTTLE_BUDGET_MS` (default 20000); a node that keeps refusing
past that gets its refusal passed on and the batch fails as before. While
refusals arrive, the client halves the requests it keeps in flight to that
node (at most once per 250 ms) and regains one slot per window of successful
answers, so it settles below the limit instead of running into it again.

An answer that is not data for its request (an error page in place of a
JSON-RPC body, a block of another height or hash, receipts naming another
block) is asked again up to three times. When the blocks of a range do not
link (a block whose parent is not the block read below it, as when two views
of the chain answer behind one address), the pair is read again, at most
twice, before the range is checked. Answers that still do not bind fail the
batch exactly as before; nothing is committed that the canonical checks have
not verified.

While a range commits, the processor writes at most one `info` line every ten
seconds, `canonical range committed`, with `from`, `to`, `blocks`, `ms` (wall
time since the previous line), `requests` (node requests sent), `retries`,
`rateLimited` (refusals received), `inconsistentAnswers` and `failedBatches`
for that interval. The ingest rate is `blocks / ms * 1000`.

The ten-second interval limits logging only. `lastPassMs` measures the last
successful pass from head request through processing, and `lastPassBlocks`
counts that pass alone. The interval request counters cover the qualification
transport. They exclude the independent committed-source client and cannot
be used to calculate RPC latency.
