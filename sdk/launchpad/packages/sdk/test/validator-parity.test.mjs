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

const vectors = [null, false, true, 0, -1, 1, 1.5, '', '🚀', '\ud800', '0', '01', '1e2', '9007199254740993',
  (2n ** 256n - 1n).toString(), (2n ** 256n).toString(), '9223372036854775807', '9223372036854775808',
  wire.provenance.pool, [], ['x', 'x'], {}, { unknown: 1 }, wire.subscribe];

// Build a valid witness for each schema before isolating a single bad field.
// References get their own witnesses in the outer $defs loop.
function witness(schema, defs) {
  if (schema.$ref) return witness(defs[schema.$ref.split('/').at(-1)], defs);
  if ('const' in schema) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.anyOf || schema.oneOf) return witness((schema.anyOf ?? schema.oneOf)[0], defs);
  switch ([schema.type].flat()[0]) {
    case 'object':
      return Object.fromEntries((schema.required ?? []).map(key => [key, witness(schema.properties[key], defs)]));
    case 'array':
      return Array.from({ length: schema.minItems ?? 0 }, () => witness(schema.items, defs));
    case 'boolean': return true;
    case 'number':
    case 'integer': return schema.minimum ?? 0;
    case 'string': {
      const id = '00000000-0000-7000-8000-000000000000';
      const address = wire.provenance.pool;
      const pattern = new RegExp(schema.pattern ?? '', 'u');
      const format = fullFormats[schema.format];
      function matches(value) {
        if (!pattern.test(value)) return false;
        if (!format) return true;
        if (typeof format === 'function') return format(value);
        return format instanceof RegExp ? format.test(value) : format.validate(value);
      }
      return ['A'.repeat(schema.minLength ?? 1), '1', address, '0x', '0x' + '1'.repeat(64),
        '0x' + '1'.repeat(130), '1'.repeat(64), 'a'.repeat(43), 'UTC', 'en', '/v1/path', '/v2/path',
        id, '2026-01-01T00:00:00.000Z', 'https://example.org', 'wss://example.org',
        'market.rankings.trending', 'market.candles.' + address + '.1m',
        'bounties.' + id + '.updates', 'rooms.' + id + '.messages', 'streams.' + id + '.status',
        ...['market.price', 'market.stats', 'market.trades', 'private.notifications',
          'private.orders', 'private.portfolio', 'private.rewards'].map(n => n + '.' + address),
      ].find(matches);
    }
    default: return null;
  }
}

function mutations(schema, defs, compare) {
  let count = 0;
  function visit(node, wrap) {
    if (node.$ref) return;
    if (node.items) visit(node.items, value => wrap([value]));
    if (!node.properties) return;
    const base = witness(node, defs);
    if (node.required?.length) {
      assert.ok(compare(wrap(base)), JSON.stringify(base));
      for (const key of node.required) {
        const copy = { ...base };
        delete copy[key];
        assert.equal(compare(wrap(copy)), false, key);
        copy[key] = typeof base[key] === 'boolean' ? 'wrong' : false;
        assert.equal(compare(wrap(copy)), false, key);
        count++;
      }
    }
    for (const [key, child] of Object.entries(node.properties)) {
      visit(child, value => wrap({ ...base, [key]: value }));
    }
  }
  visit(schema, value => value);
  // A new schema shape must not silently escape the mutation walk.
  function requiredFields(node) {
    if (!node || typeof node !== 'object') return 0;
    return Object.values(node).reduce((n, child) => n + requiredFields(child),
      Array.isArray(node.required) ? node.required.length : 0);
  }
  assert.equal(count, requiredFields(schema));
  return count;
}

for (const [version, file, index] of [
  [1, 'schemas.gen.json', contractValidators],
  [2, 'schemas-v2.gen.json', v2ContractValidators],
]) {
  test('v' + version + ' decoder parity on every definition and recorded wire frames', t => {
    const document = read('../src/' + file);
    const ajv = reference(document);
    assert.deepEqual(Object.keys(index).sort(), Object.keys(document.$defs).sort());
    let fields = 0, accepted = 0, rejected = 0;
    function compare(name, value) {
      const old = ajv.getSchema('kindle#/$defs/' + name);
      const expected = old(value);
      assert.equal(index[name](value), expected, name);
      if (!expected) {
        const messages = errors => errors.map(e => [e.instancePath, e.message]);
        assert.deepEqual(messages(index[name].errors), messages(old.errors), name);
      }
      if (expected) accepted++;
      else rejected++;
      return expected;
    }
    for (const name of Object.keys(index)) {
      fields += mutations(document.$defs[name], document.$defs, value => compare(name, value));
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
    t.diagnostic(JSON.stringify({ schemas: Object.keys(index).length, fields, valid, accepted, rejected }));
  });
}

test('operation path, query and header validators agree with the original schemas', t => {
  let fields = 0;
  const document = read('../src/schemas-v2.gen.json');
  const ajv = reference(document);
  function compare(key, schema) {
    const old = ajv.compile(JSON.parse(JSON.stringify(schema), (field, value) =>
      field === '$ref' && value.startsWith('#/') ? 'kindle' + value : value));
    fields += mutations(schema, document.$defs, value => {
      assert.equal(operationValidators[key](value), old(value), key);
      return old(value);
    });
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
  t.diagnostic(JSON.stringify({ operations: Object.keys(operationDefinitions).length, fields }));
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

test('every market operation rejects malformed success bodies through the full decoder', async () => {
  const { Operations, SdkClient } = await import('../dist/index.js');
  const market = await import('../dist/validators-market.gen.js');
  const document = read('../src/schemas-v2.gen.json');
  const ajv = reference(document);
  const origin = 'http://127.0.0.1';
  const stream = 'ws://127.0.0.1';
  let requests = 0;
  const client = new SdkClient({
    apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: stream,
    approvedStreamOrigins: [stream], production: false,
  }, async () => {
    requests++;
    return Response.json({});
  });
  const operations = new Operations(client);
  assert.equal(Object.keys(market.operationDefinitions).length, 14);
  for (const [name, definition] of Object.entries(market.operationDefinitions)) {
    const input = { path: {}, query: {} };
    for (const p of definition.parameters) {
      if (p.required) input[p.in][p.name] = witness(p.schema, document.$defs);
    }
    if (definition.body) input.body = witness(document.$defs[definition.body], document.$defs);
    const original = ajv.getSchema('kindle#/$defs/' + definition.response);
    assert.equal(original({}), false);
    const reason = original.errors.map(e => 'data' + e.instancePath + ' ' + e.message).join(', ');
    await assert.rejects(operations.call(name, input), {
      name: 'TypeError', message: 'Invalid v2 contract ' + definition.response + ': ' + reason,
    }, name);
  }
  assert.equal(requests, 14);
});
