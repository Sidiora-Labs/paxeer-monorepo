import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { fullFormats } from 'ajv-formats/dist/formats.js';
import { contractValidators } from '../dist/validators-v1.gen.js';
import { v2ContractValidators } from '../dist/validators-v2.gen.js';
import { operationValidators } from '../dist/validators-operations.gen.js';
import { operationDefinitions } from '../dist/operations.gen.js';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const wire = read('../../../../../apps/launchpad/web/src/core/test-fixtures/market-production/core-api-wire.json');

// Compile the complete, unmodified documents with the original emitter's Ajv options.
function reference(document) {
  const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: true, allowUnionTypes: true, inlineRefs: false });
  for (const [name, format] of Object.entries(fullFormats)) ajv.addFormat(name, format);
  return ajv.addSchema(document, 'kindle');
}

const vectors = [null, false, true, 0, -1, 1, 1.5, '', '0', '01', '1e2', '9007199254740993',
  (2n ** 256n - 1n).toString(), (2n ** 256n).toString(), '9223372036854775807', '9223372036854775808',
  wire.provenance.pool, [], ['x', 'x'], {}, { unknown: 1 }, wire.subscribe];

for (const [version, file, index] of [
  [1, 'schemas.gen.json', contractValidators],
  [2, 'schemas-v2.gen.json', v2ContractValidators],
]) {
  test('v' + version + ' decoder parity on every definition and recorded wire frames', t => {
    const document = read('../src/' + file);
    const ajv = reference(document);
    assert.deepEqual(Object.keys(index).sort(), Object.keys(document.$defs).sort());
    let accepted = 0, rejected = 0;
    function compare(name, value) {
      const expected = ajv.getSchema('kindle#/$defs/' + name)(value);
      assert.equal(index[name](value), expected, name);
      if (expected) accepted++;
      else rejected++;
      return expected;
    }
    for (const name of Object.keys(index)) {
      for (const value of vectors) compare(name, value);
    }
    const samples = [
      ['Subscribe', wire.subscribe], ['TopicSnapshot', wire.snapshot.body.data.snapshot],
      ['TopicSnapshotReadResponse', wire.snapshot.body], ['StatsResponse', wire.stats.body],
      ['TradesResponse', wire.trades.body], ['TradesResponse', wire.tradesFirstPage.body],
      ['CandlesResponse', wire.candles.body],
      ...[...wire.liveFrames, ...wire.replayFrames].map(frame => [frame.op ? 'StreamControl' : 'StreamEvent', frame]),
    ];
    for (const [key, { status, body }] of Object.entries(wire.v2Reads.responses)) {
      const type = ['Platform', 'PoolDetail', 'PoolList', 'Rankings', 'StatsBatch'].find(prefix => key.startsWith(prefix[0].toLowerCase() + prefix.slice(1)));
      samples.push([status >= 400 ? 'Error' : type + 'Response', body]);
    }
    let valid = 0;
    for (const [name, value] of samples) {
      if (!index[name]) continue;
      if (compare(name, value)) valid++;
      for (const key of Object.keys(value)) {
        const copy = { ...value };
        delete copy[key];
        compare(name, copy);
        compare(name, { ...value, [key]: false });
      }
    }
    assert.ok(valid > 0);
    t.diagnostic(JSON.stringify({ valid, accepted, rejected }));
  });
}

test('operation path, query and header validators agree with the original schemas', () => {
  const ajv = reference(read('../src/schemas-v2.gen.json'));
  function compare(key, schema) {
    const old = ajv.compile(JSON.parse(JSON.stringify(schema), (field, value) =>
      field === '$ref' && value.startsWith('#/') ? 'kindle' + value : value));
    for (const value of [...vectors, { category: 'trending' }, { limit: 10 }, { pool: wire.provenance.pool }]) {
      assert.equal(operationValidators[key](value), old(value), key);
    }
  }
  for (const [name, definition] of Object.entries(operationDefinitions)) {
    for (const location of ['path', 'query']) {
      const params = definition.parameters.filter(p => p.in === location);
      compare(name + ':' + location, {
        type: 'object', additionalProperties: false,
        properties: Object.fromEntries(params.map(p => [p.name, p.schema])),
        required: params.filter(p => p.required).map(p => p.name),
      });
    }
    for (const parameter of definition.parameters.filter(p => p.in === 'header')) {
      compare(name + ':header:' + parameter.name, parameter.schema);
    }
  }
});

test('market input validators and definitions agree with the full catalog', async () => {
  const market = await import('../dist/validators-market.gen.js');
  for (const [name, definition] of Object.entries(market.operationDefinitions)) {
    assert.deepEqual(definition, operationDefinitions[name]);
    for (const key of Object.keys(operationValidators).filter(key => key.startsWith(name + ':'))) {
      for (const sample of vectors) {
        assert.equal(market.operationValidators[key](sample), operationValidators[key](sample), key);
      }
    }
  }
});
