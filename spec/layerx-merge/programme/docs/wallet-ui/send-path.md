# Wallet: the send path and its repairs

The causes that stop or misreport a send, by number, and the tasks that repair them; each task proves a real send on the isolated test chain.

## Causes

- 0. Recurring refusals on an embedded account: nonce loop at the sequencer
- 1. Embedded, every send, native and token: the SDK body is refused by the gateway schema
- 2. Embedded: connect never completes, so there is nothing to send from
- 3. Both kinds: an empty balance stops the send before review
- 4. On-device: every node or network error becomes the text "-32602"
- 5. On-device: the RPC address is unset, or blocked by the page's connect policy
- 6. Embedded: a send that may have landed is shown as failed
- 7. Embedded: a gateway refusal that contains "rejected" is shown as a user refusal
- 8. Embedded: no approval step

## Proposed tasks

Each task proves a real send on the isolated test chain from `tools/qualification/paxeer-x/fixtures/merged_runtime_fixture.py`. That fixture enables the sequencer with a 16/64/3s nonce queue (`:472`) and a sequencer leader (`:566-607`). No other chain fixture is used. Wallet tasks in `spec/layerx-merge/spec.kvx` gate on named cases in a `verify_cmd`, with a check that no case is `todo`, `pending` or zero (as in the `apps/wallet` approval task). A chain-behaviour case must run against the fixture chain, not against `services/wallet/gateway/test/support/chain.ts` or a JSON fixture.

### T1. SDK and gateway agree on the send body

- **Causes:** 1, 6.
- **Paths:** `sdk/wallet/src/provider.ts`, `sdk/wallet/src/types.ts`, `sdk/wallet/test/provider.test.ts`, `sdk/wallet/test/fixtures/gateway/wallet-send.json`.
- **Change:**
  - the SDK keeps checking `from` against the account but does not put it on the wire;
  - `assertSendTxResponse` accepts the 202 `outcome_unknown` body as a submitted transfer with `tx_hash` and `nonce`, to be polled, never resent.
- **Acceptance:**
  - every body the SDK posts to `/v1/wallet/send` passes `SendTxBody` from `services/wallet/gateway/src/schemas/tx.ts`, imported in the case, not copied;
  - a 202 `outcome_unknown` returns its hash.
- **Cases:**
  - `send_body_passes_the_gateway_schema_for_native_and_token`;
  - `send_outcome_unknown_returns_the_hash_to_poll`.

### T2. Gateway: held is not rejected; the nonce follows the sequencer

- **Causes:** 0.
- **Paths:**
  - `services/wallet/gateway/src/rpc/pool.ts` (`sendRawTransactionVia`: a new `TransactionHeldError` for `ErrNonceHeld` and same-nonce-held, never a `TransactionRejectedError`);
  - `services/wallet/gateway/src/nonce/store.ts` (`broadcastReserved` tracks a held hash instead of releasing it; `resolve()` caps the floor at the sequencer's own next nonce and releases outstanding rows the sequencer does not know once they are past grace);
  - `services/wallet/gateway/src/routes/sign.ts:800-870` (held gives 202 `{status:'held', tx_hash, nonce, retry:'poll_receipt'}` and the journal entry stays `signed`);
  - `services/wallet/gateway/src/routes/humanSendRecovery.ts` (re-sends held entries in nonce order).
- **Acceptance:** on the fixture chain, a wallet whose gateway nonce is ahead of the sequencer's:
  - gets its lower nonce reissued;
  - its held transaction executes once the gap is filled;
  - no nonce is released while it is held at the sequencer.
- **Cases** (in a new `services/wallet/gateway/test/e2e/sequencer-nonce-gap.e2e.test.ts` on the merged fixture):
  - `held_send_keeps_its_nonce_and_executes_after_the_gap_fills`;
  - `gateway_nonce_ahead_of_sequencer_reissues_the_missing_nonce`;
  - `member_known_unsequenced_nonce_is_released_after_grace`.

### T3. Gateway: idempotent send and repeat payments

- **Causes:** 0 (retarget).
- **Paths:**
  - `services/wallet/gateway/src/db/signatureAccounting.ts` (key the reservation on an explicit idempotency key or the operation, not on the request body alone; release a reservation whose send was refused or whose window has ended);
  - `services/wallet/gateway/src/schemas/tx.ts` (optional `Idempotency-Key` header, read in the route);
  - `services/wallet/gateway/src/routes/sign.ts` (a retry with the same key returns the first outcome; without a key every send is a new operation);
  - `sdk/wallet/src/provider.ts` (sends one key per user send and reuses it on "Try again").
- **Acceptance:** on the fixture chain:
  - two identical payments in a row both execute;
  - a retry with the same key after a fee change returns the first hash and signs nothing new;
  - no 500 carries accounting text.
- **Cases:**
  - `identical_payment_twice_executes_twice`;
  - `retry_with_the_same_key_returns_the_first_hash`;
  - `refused_send_releases_its_reservation`.

### T4. Gateway: user-facing error bodies

- **Causes:** 0, 7.
- **Paths:** `services/wallet/gateway/src/routes/sign.ts` (the catch at `:532-536` and `:858-870`: a stable `error` code plus a plain `message`, with no raw node or database text; the raw text goes to the log only), `services/wallet/gateway/test/sequencer-broadcast-outcomes.test.ts`.
- **Acceptance:** every refusal of `/v1/wallet/send` has `{error, message}` from a closed list (`nonce_gap_pending`, `insufficient_funds`, `simulation_failed`, `send_in_progress`, `send_failed`).
- **Cases:**
  - `send_refusals_carry_a_closed_code_and_a_plain_message`;
  - `no_refusal_body_contains_node_or_database_text`.

### T5. Web wallet: true failure text, no false refusal, RPC readiness

- **Causes:** 4, 5, 7.
- **Paths:**
  - `apps/wallet/src/lib/wallet/v2/provider.ts` (`:292-294` keeps the node message and code; it never maps to -32602);
  - `apps/wallet/src/widgets/send/sendEntry.ts` (`isRejection` only for code 4001 or `UserRejectedRequestError`);
  - `apps/wallet/src/wallet/WalletProvider.tsx` (local read provider with a static network and a timeout; a missing RPC address is reported as "The network is not reachable.");
  - `apps/wallet/src/widgets/send/SendFlowProvider.tsx` (maps the closed gateway codes from T4 and the node errors to one-line messages);
  - `apps/wallet/src/widgets/send/steps/ResultStep.tsx`.
- **Acceptance:**
  - on the fixture chain, an on-device send with too little balance for gas shows "Not enough PAX to pay the network fee.";
  - an RPC that is down shows the network message within 10 s;
  - a gateway `send_rejected` never shows "Request was not approved".
- **Cases:**
  - `local_send_shows_the_node_reason`;
  - `local_send_without_rpc_ends_with_a_message`;
  - `gateway_rejected_text_is_not_a_user_refusal`;
  - `local_native_and_token_send_execute_on_the_test_chain` (against the merged fixture, funded account).
- **Render:** send result, failed state, phone 390 and desktop 1280.

### T6. Web wallet: approval for embedded sends

- **Causes:** 8.
- **Paths:** `apps/wallet/src/wallet/approval/ApprovalHost.tsx`, `apps/wallet/src/wallet/approval/host.ts`.
- **Acceptance:** an embedded send shows "Approve request" with the same facts as on-device before the gateway call; a refusal sends nothing.
- **Cases:**
  - `embedded_send_waits_for_approval`;
  - `embedded_refusal_posts_nothing`.

### T7. End-to-end: embedded send from SDK to chain

- **Causes:** 1, 0, 2.
- **Paths:** `services/wallet/gateway/test/e2e/wallet-send-sdk.e2e.test.ts` (new).
- **Acceptance:** the real `@paxeer/wallet` `PaxeerProvider` runs against the real gateway, with attestors, a binding station and the merged fixture chain. It must:
  - provision and bind;
  - send native and token;
  - read both receipts from the chain;
  - provision with no station refuses with a typed 503, and the SDK surfaces it as a connect error.
- **Cases:**
  - `sdk_embedded_native_send_executes_on_the_test_chain`;
  - `sdk_embedded_token_send_executes_on_the_test_chain`;
  - `provision_without_station_is_a_typed_connect_error`.

## Caller-supplied nonce

A caller of the send route may supply its own nonce. This section adds to the tasks T1, T2 and T3; its cases run on the same fixture chain with the sequencer on. The closed list of T4 gains `nonce_gap` and `nonce_used`.

- **As it stands:**
  - a caller may set `tx.nonce`, which the gateway reserves with `reserveClientNonce`. When that nonce is above the transaction count of the chain for the sender and no outstanding entry of the gateway fills the gap, the sequencer keeps the transaction held at submitted, awaiting its nonce. The gateway reports this as 422 `send_rejected` with the raw text of the node, and the next identical attempt is told that the same nonce is already receipted or held. The caller cannot tell that it is one nonce ahead and repeats without end;
  - such a gap arises after a 202 `outcome_unknown` answer (`must_not_resubmit: true`, `retry: poll_receipt`) whose transaction never reached a node: the caller counts the nonce as used, the chain never sees it, and nothing tells the caller that the nonce is free again. The signed bytes of a send of value 0 are not retained, so the gateway cannot send it again either;
  - a repeat of an identical body then ends in a 500 that carries accounting text.
- **Acceptance:**
  - a. a send whose supplied nonce is above the lowest free nonce (the count of the chain plus the outstanding entries of the gateway itself) is refused before signing and before any reservation, with 409, the code `nonce_gap` and the fields `expected_nonce` and `supplied_nonce`, and with no raw text of the node. Nothing is signed, no signature accounting is consumed and no reservation stays;
  - b. a send whose supplied nonce is below the count of the chain is refused with 409, the code `nonce_used` and the field `expected_nonce`;
  - c. the held answer of the sequencer is never mapped to a rejection: it is an outcome of its own (accepted, waiting). The answer that the same nonce is already receipted or held, given for the earlier hash of the gateway itself for the same body, is answered with that hash and not with an error;
  - d. after an `outcome_unknown` answer the gateway keeps the signed bytes of every send, not only of a send that carries a value, in the existing recovery store until the hash is mined or proven absent. The reconcile pass sends the bytes again while the receipt lookup says unknown; once a mined transaction of another hash takes the nonce, it settles the entry as replaced. The route that the 202 body names for the outcome answers `not_found_final` with `nonce_free: true` once the entry is settled as absent, so that a caller can use the nonce again;
  - e. an identical repeat never produces a 500: the reservation of a refused or released attempt is released, and a live one answers with the earlier outcome;
  - f. the SDK maps `nonce_gap` and `nonce_used` to typed errors that carry `expected_nonce`.
- **Where:** a to d with T2 and T4 in the task that owns the send route, the nonce store and the recovery of a send (it also takes `services/wallet/gateway/src/routes/approvalRecovery.ts`); e with T3; f with T1 (it also takes `sdk/wallet/src/errors.ts` and `sdk/wallet/test/errors.test.ts`).
- **Cases:**
  - `supplied_nonce_above_the_lowest_free_nonce_is_refused_before_signing`;
  - `supplied_nonce_below_the_chain_count_is_refused_as_used`;
  - `held_send_is_an_outcome_and_its_repeat_answers_with_the_first_hash`;
  - `unknown_outcome_keeps_the_signed_bytes_and_ends_absent_with_the_nonce_free`;
  - `unknown_outcome_ends_replaced_when_another_hash_takes_the_nonce`;
  - `identical_repeat_answers_with_the_earlier_outcome_and_never_with_a_500`;
  - `nonce_gap_and_nonce_used_are_typed_errors_with_the_expected_nonce`.
