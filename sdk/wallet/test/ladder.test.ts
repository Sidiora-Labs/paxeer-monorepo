import {
  authenticatedReceipt,
  committedReceipt,
  committedVector,
  nodeVector,
  receiptPins,
  receiptWireKeys,
} from './support/receipt-recordings.js';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it, test } from 'vitest';
import {
  JOURNEY_STATES,
  LADDER_RUNGS,
  decodeExplorerStatus,
  decodeJourney,
  decodeSequencerReceipt,
  JsonRpcClient,
  observeTransfer,
  recoverTransferObservation,
  readExplorerStatus,
  statusLadder,
  submittedTransfer,
  type ExplorerRung,
  type ExplorerTransactionStatus,
  type JourneyState,
  type LadderRung,
  type LadderSource,
  type LadderStep,
  type SequencerRung,
  type TransferRpc,
} from '../src/index.js';

const fixtureDir = new URL('./fixtures/', import.meta.url);
const schemaDir = new URL('../../../services/human/schema/human-api/', import.meta.url);

const explorerAnswers = JSON.parse(
  readFileSync(new URL('explorer-status.json', fixtureDir), 'utf8')
) as Record<SequencerRung, ExplorerTransactionStatus>;
const explorerStatuses: Record<string, ExplorerTransactionStatus> = Object.fromEntries(
  Object.values(explorerAnswers).map((answer, index) => [`0x${`e${index + 1}`.repeat(32)}`, answer])
);
const sequencerAnswers = {
  submitted: { rung: 'submitted', txHash: committedReceipt.txHash, nonce: committedReceipt.nonce },
  receipted: committedVector.receiptJson,
  committed: committedReceipt,
} as const;
const transferHash = String(sequencerAnswers.committed.txHash);
const transferBlock = String(sequencerAnswers.committed.blockNumber);
const transferBlockHash = String(sequencerAnswers.committed.blockHash);
const receiptedAnswer = sequencerAnswers.receipted;
const observations: Record<string, { sequencer: unknown; explorer?: ExplorerTransactionStatus }> = {
  receipted: { sequencer: receiptedAnswer },
  submitted: { sequencer: sequencerAnswers.submitted },
  missing: { sequencer: null },
  foreign: { sequencer: { ...receiptedAnswer, txHash: `0x${'ff'.repeat(32)}` } },
  wrongBlock: { sequencer: { ...receiptedAnswer, blockNumber: '0x3e9' } },
  wrongHash: { sequencer: { ...receiptedAnswer, blockHash: `0x${'ff'.repeat(32)}` } },
  matching: { sequencer: receiptedAnswer, explorer: explorerAnswers.committed },
  mismatching: {
    sequencer: receiptedAnswer,
    explorer: {
      ...explorerAnswers.committed,
      block_number: Number(BigInt(transferBlock)) + 1,
    },
  },
  noBlock: {
    sequencer: receiptedAnswer,
    explorer: { ...explorerAnswers.committed, block_number: null },
  },
  uncommitted: {
    sequencer: receiptedAnswer,
    explorer: { ...explorerAnswers.receipted, block_number: Number(BigInt(transferBlock)) },
  },
  nodeCommitted: { sequencer: sequencerAnswers.committed },
  nodeCommittedMatching: {
    sequencer: sequencerAnswers.committed,
    explorer: explorerAnswers.committed,
  },
  nodeCommittedMismatching: {
    sequencer: sequencerAnswers.committed,
    explorer: {
      ...explorerAnswers.committed,
      block_number: Number(BigInt(transferBlock)) + 1,
    },
  },
};
const observationRequests: { method: string; params: unknown[] }[] = [];

let server: Server;
let base: string;

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const observationPath = /^\/observe\/([A-Za-z]+)(.*)$/.exec(req.url ?? '');
  const observation = observationPath ? observations[observationPath[1] as string] : undefined;
  if (observation && observationPath) {
    if (
      req.method === 'GET' &&
      observationPath[2] === `/api/v2/transactions/${transferHash}/status` &&
      observation.explorer
    ) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(observation.explorer));
      return;
    }
    if (req.method === 'POST' && observationPath[2] === '') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const request = JSON.parse(body);
      observationRequests.push({ method: request.method, params: request.params });
      const exchanges = [
        { method: 'eth_chainId', params: [], result: '0x7d' },
        {
          method: 'eth_getTransactionReceipt',
          params: [transferHash],
          result: {
            transactionHash: transferHash,
            blockNumber: transferBlock,
            blockHash: transferBlockHash,
            status: sequencerAnswers.committed.status,
            logs: sequencerAnswers.committed.logs,
          },
        },
        {
          method: 'eth_getBlockByNumber',
          params: [transferBlock, false],
          result: {
            number: transferBlock,
            hash: transferBlockHash,
            transactions: [transferHash],
          },
        },
        { method: 'pax_sequencerReceipt', params: [transferHash], result: observation.sequencer },
        { method: 'px_getReceiptKeys', params: [], result: receiptWireKeys(committedReceipt) },
        {
          method: 'eth_getRawTransactionByHash',
          params: [transferHash],
          result: committedVector.rawTransaction,
        },
      ];
      const exchange = exchanges.find(
        (entry) =>
          entry.method === request.method &&
          JSON.stringify(entry.params) === JSON.stringify(request.params)
      );
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: request.id,
          ...(exchange
            ? { result: exchange.result }
            : {
                error: { code: -32602, message: 'No recorded exchange for this request' },
              }),
        })
      );
      return;
    }
  }
  const match = /^\/api\/v2\/transactions\/(0x[0-9a-f]{64})\/status$/.exec(req.url ?? '');
  const body = match ? explorerStatuses[match[1] as string] : undefined;
  if (req.method !== 'GET' || body === undefined) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ message: 'Not found' }));
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

beforeAll(async () => {
  server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  );
});

function observationRpc(name: string): TransferRpc {
  const client = new JsonRpcClient({ url: `${base}/observe/${name}` });
  return (method, params) => client.call(method, params);
}

function status_ladder_from_sequencer_receipt_steps_up_to_the_node_rung() {
  const submitted = decodeSequencerReceipt(sequencerAnswers.submitted);
  const receipted = decodeSequencerReceipt(
    receiptedAnswer,
    transferHash,
    receiptPins(receiptedAnswer)
  );
  const committed = decodeSequencerReceipt(
    sequencerAnswers.committed,
    transferHash,
    receiptPins(committedReceipt)
  );

  expectTypeOf(statusLadder.fromSequencerReceipt(submitted)).toEqualTypeOf<readonly LadderStep[]>();
  expect(statusLadder.fromSequencerReceipt(submitted)).toEqual([
    { rung: 'submitted', source: 'receipt', state: 'submitted' },
  ]);
  expect(statusLadder.fromSequencerReceipt(receipted, receiptPins(receiptedAnswer))).toEqual([
    { rung: 'submitted', source: 'receipt', state: 'receipted' },
    { rung: 'receipted', source: 'receipt', state: 'receipted' },
  ]);
  expect(statusLadder.fromSequencerReceipt(committed, receiptPins(committedReceipt))).toEqual([
    { rung: 'submitted', source: 'receipt', state: 'committed' },
    { rung: 'receipted', source: 'receipt', state: 'committed' },
    { rung: 'committed', source: 'receipt', state: 'committed' },
  ]);

  for (const answer of [submitted, receipted, committed]) {
    expect(() =>
      statusLadder.fromSequencerReceipt({ ...answer, status: '0x0' }, receiptPins(committedReceipt))
    ).toThrow();
  }
  const reverted = nodeVector('V2-layerxledger-revert').receiptJson;
  expect(statusLadder.fromSequencerReceipt(reverted, receiptPins(reverted))).toEqual([
    { rung: 'submitted', source: 'receipt', state: 'receipted' },
  ]);
}

test(
  status_ladder_from_sequencer_receipt_steps_up_to_the_node_rung.name,
  status_ladder_from_sequencer_receipt_steps_up_to_the_node_rung
);

function recover_transfer_observation_maps_legacy_rungs_onto_the_merged_ladder() {
  const identity = { hash: transferHash, chainId: 125 };
  const legacySteps = [
    { rung: 'instant', source: 'receipt', state: `instant:${transferBlockHash}` },
    { rung: 'sealed', source: 'explorer', state: `sealed:${transferBlockHash}` },
    { rung: 'final', source: 'explorer', state: `final:${transferBlockHash}` },
    { rung: 'final', source: 'anchor', state: `final:${transferBlockHash}` },
  ];
  const evidence = {
    blockNumber: Number(BigInt(transferBlock)),
    blockHash: transferBlockHash,
    steps: legacySteps,
    sequencer: receiptedAnswer,
  };
  const recoveredEvidence = {
    ...evidence,
    steps: [
      { rung: 'receipted', source: 'receipt', state: `instant:${transferBlockHash}` },
      { rung: 'receipted', source: 'explorer', state: `sealed:${transferBlockHash}` },
      { rung: 'committed', source: 'explorer', state: `final:${transferBlockHash}` },
    ],
  };

  for (const stored of [
    { identity, truth: 'included', ...evidence },
    { identity, truth: 'unknown', steps: [], blockNumber: null, lastVerified: evidence },
  ]) {
    expect(recoverTransferObservation(identity, stored, receiptPins(receiptedAnswer))).toEqual({
      ...submittedTransfer(identity),
      lastVerified: recoveredEvidence,
    });
  }
  expect(evidence.steps.map((step) => step.rung)).toEqual(['instant', 'sealed', 'final', 'final']);
  expect(
    recoverTransferObservation(
      identity,
      { identity, lastVerified: recoveredEvidence },
      receiptPins(receiptedAnswer)
    ).lastVerified
  ).toEqual(recoveredEvidence);

  for (const step of [
    { rung: 'instant', source: 'explorer', state: 'instant' },
    { rung: 'sealed', source: 'receipt', state: 'sealed' },
    { rung: 'final', source: 'receipt', state: 'final' },
    { rung: 'unexpected', source: 'explorer', state: 'unexpected' },
  ]) {
    expect(
      recoverTransferObservation(identity, {
        identity,
        lastVerified: { ...evidence, steps: [step] },
      })
    ).toEqual(submittedTransfer(identity));
  }
}

test(
  recover_transfer_observation_maps_legacy_rungs_onto_the_merged_ladder.name,
  recover_transfer_observation_maps_legacy_rungs_onto_the_merged_ladder
);

async function observe_transfer_reaches_receipted_from_the_sequencer_receipt() {
  const submitted = submittedTransfer({ hash: transferHash, chainId: 125 });
  const start = observationRequests.length;
  const observation = await observeTransfer(observationRpc('receipted'), submitted);
  expect(observationRequests.slice(start)).toEqual([
    { method: 'eth_chainId', params: [] },
    { method: 'eth_getTransactionReceipt', params: [transferHash] },
    { method: 'eth_getBlockByNumber', params: [transferBlock, false] },
    { method: 'pax_sequencerReceipt', params: [transferHash] },
    { method: 'px_getReceiptKeys', params: [] },
    { method: 'eth_getRawTransactionByHash', params: [transferHash] },
  ]);
  expect(observation.truth).toBe('included');
  expect(observation.blockNumber).toBe(Number(BigInt(transferBlock)));
  expect(observation.sequencer).toEqual(authenticatedReceipt(receiptedAnswer));
  expect(observation.steps).toEqual([
    { rung: 'receipted', source: 'receipt', state: `receipted:${transferBlockHash}` },
  ]);
  expect(statusLadder.highest(observation.steps)?.rung).toBe('receipted');
  expect(observation.lastVerified).toEqual({
    blockNumber: Number(BigInt(transferBlock)),
    blockHash: transferBlockHash,
    steps: observation.steps,
    sequencer: authenticatedReceipt(receiptedAnswer),
  });
  const recovered = recoverTransferObservation(
    submitted.identity,
    JSON.parse(
      JSON.stringify(observation, (_key, value) =>
        typeof value === 'bigint' ? value.toString() : value
      )
    ),
    receiptPins(receiptedAnswer)
  );
  expect(recovered.truth).toBe('submitted');
  expect(recovered.lastVerified).toEqual({
    ...observation.lastVerified,
    sequencer: receiptedAnswer,
  });
  const reobserved = await observeTransfer(observationRpc('receipted'), recovered);
  expect(reobserved.sequencer).toEqual(authenticatedReceipt(receiptedAnswer));
  expect(statusLadder.highest(reobserved.steps)?.rung).toBe('receipted');
  for (const name of ['foreign', 'wrongBlock', 'wrongHash']) {
    await expect(observeTransfer(observationRpc(name), submitted)).rejects.toThrow(TypeError);
  }
  const waiting = await observeTransfer(observationRpc('submitted'), submitted);
  expect(waiting.sequencer).toEqual(sequencerAnswers.submitted);
  expect(statusLadder.highest(waiting.steps)?.rung).toBe('submitted');
  const missing = await observeTransfer(observationRpc('missing'), submitted);
  expect(missing.sequencer).toBeUndefined();
  expect(missing.steps).toEqual([]);
}

test(
  observe_transfer_reaches_receipted_from_the_sequencer_receipt.name,
  observe_transfer_reaches_receipted_from_the_sequencer_receipt
);

async function observe_transfer_reaches_committed_only_with_a_matching_explorer_block() {
  const submitted = submittedTransfer({ hash: transferHash, chainId: 125 });
  for (const name of [
    'matching',
    'mismatching',
    'noBlock',
    'uncommitted',
    'nodeCommittedMatching',
    'nodeCommittedMismatching',
  ]) {
    const observation = await observeTransfer(observationRpc(name), submitted, {
      url: `${base}/observe/${name}`,
    });
    const matching = name === 'matching' || name === 'nodeCommittedMatching';
    expect(observation.blockNumber).toBe(Number(BigInt(transferBlock)));
    expect(observation.sequencer).toEqual(
      authenticatedReceipt(observations[name]!.sequencer as typeof committedReceipt)
    );
    expect(observation.steps.some((step) => step.rung === 'committed')).toBe(matching);
    expect(observation.steps.filter((step) => step.source === 'explorer')).toEqual(
      matching
        ? [{ rung: 'committed', source: 'explorer', state: `committed:${transferBlockHash}` }]
        : name === 'uncommitted'
          ? [{ rung: 'receipted', source: 'explorer', state: `receipted:${transferBlockHash}` }]
          : []
    );
    if (name === 'nodeCommittedMismatching') {
      expect(observation.steps.filter((step) => step.source === 'receipt')).toEqual([
        { rung: 'receipted', source: 'receipt', state: `receipted:${transferBlockHash}` },
      ]);
      expect(statusLadder.highest(observation.steps)?.rung).toBe('receipted');
    }
    if (name === 'nodeCommittedMatching') {
      expect(observation.steps.filter((step) => step.source === 'receipt')).toEqual([
        { rung: 'committed', source: 'receipt', state: `committed:${transferBlockHash}` },
      ]);
    }
    if (matching) {
      expect(statusLadder.highest(observation.steps)?.rung).toBe('committed');
      expect(observation.warning).toBeUndefined();
    } else if (name !== 'uncommitted') {
      expect(observation.warning).toBe('explorer status does not identify the receipt block');
    }
  }
  const nodeOnly = await observeTransfer(observationRpc('nodeCommitted'), submitted);
  expect(nodeOnly.sequencer).toEqual(authenticatedReceipt(sequencerAnswers.committed));
  expect(nodeOnly.steps.some((step) => step.rung === 'committed')).toBe(false);
  expect(nodeOnly.steps.filter((step) => step.source === 'receipt')).toEqual([
    { rung: 'receipted', source: 'receipt', state: `receipted:${transferBlockHash}` },
  ]);
  expect(statusLadder.highest(nodeOnly.steps)?.rung).toBe('receipted');
}

test(
  observe_transfer_reaches_committed_only_with_a_matching_explorer_block.name,
  observe_transfer_reaches_committed_only_with_a_matching_explorer_block
);

function schemaJourneyStates(): string[] {
  const text = readFileSync(new URL('journeys.kvx', schemaDir), 'utf8');
  const block = text.split('[type.JourneyState]')[1] ?? '';
  const variants = /variants = (\[[^\]]*\])/.exec(block);
  return JSON.parse(variants?.[1] ?? '[]') as string[];
}

describe('statusLadder', () => {
  function ladder_rungs_are_submitted_receipted_committed_in_order() {
    expectTypeOf<LadderRung>().toEqualTypeOf<SequencerRung>();
    expect(LADDER_RUNGS).toEqual(['submitted', 'receipted', 'committed']);
    expect(statusLadder.rungs).toBe(LADDER_RUNGS);
    expect(statusLadder.tables.explorer).toEqual({
      submitted: 'submitted',
      receipted: 'receipted',
      committed: 'committed',
    });
    for (const rung of LADDER_RUNGS) {
      expect(statusLadder.fromExplorer(rung)).toEqual({ rung, source: 'explorer', state: rung });
    }
    const steps = LADDER_RUNGS.map((rung) => statusLadder.fromExplorer(rung));
    expect(statusLadder.highest(steps)).toEqual({
      rung: 'committed',
      source: 'explorer',
      state: 'committed',
    });
    expect(statusLadder.highest([...steps].reverse())).toEqual(steps[2]);
    expect(statusLadder.highest(steps.slice(0, 2))).toEqual(steps[1]);
  }

  test(
    ladder_rungs_are_submitted_receipted_committed_in_order.name,
    ladder_rungs_are_submitted_receipted_committed_in_order
  );

  function ladder_journey_states_map_onto_the_three_rungs_without_an_anchor_source() {
    expectTypeOf<LadderSource>().toEqualTypeOf<'receipt' | 'explorer' | 'journey'>();
    const expected: Record<JourneyState, LadderRung | null> = {
      'getting-ready': null,
      sending: 'submitted',
      processing: 'receipted',
      done: 'receipted',
      'done-finalised': 'committed',
      'still-checking': null,
      refused: null,
      'waiting-for-you': null,
      closed: null,
      'awaiting-approval': null,
    };
    expect(statusLadder.tables.journey).toEqual(expected);
    expect(Object.keys(statusLadder.tables.journey)).toEqual([...JOURNEY_STATES]);
    expect(Object.keys(statusLadder.tables.journey)).toEqual(schemaJourneyStates());
    for (const state of JOURNEY_STATES) {
      expect(statusLadder.fromJourney(state)).toEqual({
        rung: expected[state],
        source: 'journey',
        state,
      });
    }
    expect(Object.keys(statusLadder.tables)).toEqual(['explorer', 'journey']);
    expect(statusLadder.tables).not.toHaveProperty('anchor');
    expect(statusLadder).not.toHaveProperty('fromAnchor');
    expect(() => statusLadder.fromJourney('pending' as JourneyState)).toThrow(RangeError);
    expect(() => statusLadder.fromExplorer('final' as SequencerRung)).toThrow(RangeError);
  }

  test(
    ladder_journey_states_map_onto_the_three_rungs_without_an_anchor_source.name,
    ladder_journey_states_map_onto_the_three_rungs_without_an_anchor_source
  );

  it('ladder_explorer_table_maps_every_explorer_rung', () => {
    expect(statusLadder.tables.explorer).toEqual({
      submitted: 'submitted',
      receipted: 'receipted',
      committed: 'committed',
    });
    for (const [state, rung] of Object.entries(statusLadder.tables.explorer)) {
      expect(statusLadder.fromExplorer(state as SequencerRung)).toEqual({
        rung,
        source: 'explorer',
        state,
      });
    }
  });

  it('ladder_journey_table_maps_every_journey_state_in_the_schema', () => {
    expect(Object.keys(statusLadder.tables.journey)).toEqual(schemaJourneyStates());
    expect(Object.keys(statusLadder.tables.journey)).toEqual([...JOURNEY_STATES]);
    expect(statusLadder.tables.journey).toEqual({
      'getting-ready': null,
      sending: 'submitted',
      processing: 'receipted',
      done: 'receipted',
      'done-finalised': 'committed',
      'still-checking': null,
      refused: null,
      'waiting-for-you': null,
      closed: null,
      'awaiting-approval': null,
    });
    for (const [state, rung] of Object.entries(statusLadder.tables.journey)) {
      expect(statusLadder.fromJourney(state as JourneyState)).toEqual({
        rung,
        source: 'journey',
        state,
      });
    }
  });

  it('ladder_reads_recorded_explorer_statuses_onto_the_ladder', async () => {
    const rungs: Record<string, string | null> = {};
    for (const hash of Object.keys(explorerStatuses)) {
      const status = await readExplorerStatus(base, hash);
      expect(status).toEqual(explorerStatuses[hash]);
      rungs[status.rung] = statusLadder.fromExplorer(status).rung;
    }
    expect(rungs).toEqual({
      submitted: 'submitted',
      receipted: 'receipted',
      committed: 'committed',
    });
    await expect(readExplorerStatus(base, `0x${'00'.repeat(32)}`)).rejects.toThrow('HTTP 404');
  });

  async function ladder_explorer_status_decodes_rung_block_number_and_committed_height() {
    expectTypeOf<ExplorerRung>().toEqualTypeOf<SequencerRung>();
    expectTypeOf<ExplorerTransactionStatus>().toEqualTypeOf<{
      rung: SequencerRung;
      block_number: number | null;
      committed_height: number | null;
    }>();
    expect(Object.keys(explorerAnswers)).toEqual(['submitted', 'receipted', 'committed']);
    for (const [hash, answer] of Object.entries(explorerStatuses)) {
      expect(decodeExplorerStatus(answer)).toEqual(answer);
      const status = await readExplorerStatus(base, hash);
      expect(status).toEqual(answer);
      expect(statusLadder.fromExplorer(status)).toEqual({
        rung: answer.rung,
        source: 'explorer',
        state: answer.rung,
      });
    }
    expect(decodeExplorerStatus({ ...explorerAnswers.submitted, committed_height: null })).toEqual({
      rung: 'submitted',
      block_number: null,
      committed_height: null,
    });
    const committed = explorerAnswers.committed;
    expect(
      decodeExplorerStatus({ ...committed, committed_height: committed.block_number })
    ).toEqual({
      ...committed,
      committed_height: committed.block_number,
    });
    for (const field of ['block_number', 'committed_height']) {
      for (const value of [
        undefined,
        -1,
        1.5,
        Number.MAX_SAFE_INTEGER + 1,
        NaN,
        Infinity,
        '1000',
      ]) {
        expect(() => decodeExplorerStatus({ ...committed, [field]: value })).toThrow(TypeError);
      }
    }
    for (const rung of ['pending', 'instant', 'sealed', 'final', 'unknown']) {
      expect(() => decodeExplorerStatus({ ...committed, rung })).toThrow(TypeError);
    }
  }

  test(
    ladder_explorer_status_decodes_rung_block_number_and_committed_height.name,
    ladder_explorer_status_decodes_rung_block_number_and_committed_height
  );

  function ladder_explorer_status_refuses_a_committed_answer_below_its_block() {
    const committed = explorerAnswers.committed;
    expect(committed.block_number).toBe(Number(BigInt(transferBlock)));
    expect(() =>
      decodeExplorerStatus({ ...committed, committed_height: Number(BigInt(transferBlock)) - 1 })
    ).toThrow(new TypeError('malformed explorer status'));
    expect(() => decodeExplorerStatus({ ...committed, committed_height: null })).toThrow(
      new TypeError('malformed explorer status')
    );
    expect(() =>
      decodeExplorerStatus({ rung: committed.rung, block_number: committed.block_number })
    ).toThrow(new TypeError('malformed explorer status'));
  }

  test(
    ladder_explorer_status_refuses_a_committed_answer_below_its_block.name,
    ladder_explorer_status_refuses_a_committed_answer_below_its_block
  );

  it('ladder_maps_the_golden_journey_and_its_stages', () => {
    const recorded = JSON.parse(
      readFileSync(new URL('golden/journey.get.response.json', schemaDir), 'utf8')
    ) as {
      body: { result: unknown };
    };
    const journey = decodeJourney(recorded.body.result);
    expect(statusLadder.fromJourney(journey.state)).toEqual({
      rung: 'receipted',
      source: 'journey',
      state: 'done',
    });
    const stages = journey.stages.map((stage) => statusLadder.fromJourney(stage.state));
    expect(stages.map((step) => step.rung)).toEqual(['receipted']);
    expect(statusLadder.highest(stages)).toEqual({
      rung: 'receipted',
      source: 'journey',
      state: 'done',
    });
  });

  it('ladder_highest_picks_the_top_rung_across_sources', () => {
    const steps = [
      statusLadder.fromJourney('processing'),
      statusLadder.fromExplorer('committed'),
      statusLadder.fromJourney('still-checking'),
    ];
    expect(statusLadder.highest(steps)).toEqual({
      rung: 'committed',
      source: 'explorer',
      state: 'committed',
    });
    expect(statusLadder.highest([statusLadder.fromJourney('refused')])).toEqual({
      rung: null,
      source: 'journey',
      state: 'refused',
    });
    expect(statusLadder.highest([])).toBeNull();
    expect(statusLadder.rungs).toEqual(['submitted', 'receipted', 'committed']);
  });

  it('ladder_refuses_a_state_outside_its_tables', () => {
    expect(() => statusLadder.fromJourney('pending' as JourneyState)).toThrow(RangeError);
    expect(() => statusLadder.fromExplorer('confirmed' as SequencerRung)).toThrow(RangeError);
  });
});
