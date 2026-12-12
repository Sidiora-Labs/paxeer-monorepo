import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import standaloneCode from 'ajv/dist/standalone/index.js';
import { _ } from 'ajv/dist/compile/codegen/index.js';
import { fullFormats } from 'ajv-formats/dist/formats.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const v1Document = read('src/schemas.gen.json');
const v2Document = read('src/schemas-v2.gen.json');
const operationsSource = readFileSync(resolve(root, 'src/operations.gen.ts'), 'utf8');
const operationsMatch = /export const operationDefinitions = (\{[\s\S]*\}) as const;\s*$/.exec(operationsSource);
if (!operationsMatch) throw new Error('operations.gen.ts does not contain a JSON operation definition literal');
const operations = JSON.parse(operationsMatch[1]);
function instance() {
  const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: true, allowUnionTypes: true, inlineRefs: false, code: { source: true, esm: true, formats: _`fullFormats` } });
  for (const [name, format] of Object.entries(fullFormats)) ajv.addFormat(name, format);
  return ajv;
}

function moduleCode(ajv, exports) {
  let code = standaloneCode(ajv, exports);
  const imports = new Map([['fullFormats', 'import { fullFormats } from "ajv-formats/dist/formats.js";']]);
  // Ajv runtime helpers are CommonJS modules exporting `exports.default`. Node's native ESM
  // hands a default import the whole `module.exports` object, while bundlers that honour
  // `__esModule` (Turbopack, webpack) hand it `exports.default` directly. Resolve both shapes.
  code = code.replace(/require\("([^"]+)"\)(\.default)?/g, (_match, specifier, member) => {
    const alias = `runtime_${specifier.replace(/[^A-Za-z0-9]/g, '_')}`;
    const target = /\.[cm]?js$/.test(specifier) ? specifier : `${specifier}.js`;
    imports.set(alias, `import ${alias} from "${target}";`);
    return member ? `(typeof ${alias} === "function" ? ${alias} : ${alias}.default)` : alias;
  });
  if (/\brequire\s*\(/.test(code)) throw new Error('Generated validator code still contains require calls');
  return `${[...imports.values()].join('\n')}\n${code}\n`;
}

function declaration(indexes) {
  return `import type { ValidateFunction } from 'ajv/dist/2020.js';\n${Object.keys(indexes).map(name => `export declare const ${name}: Readonly<Record<string, ValidateFunction>>;`).join('\n')}\n`;
}

function emit(base, code, indexes, extraTypes = "") {
  mkdirSync(resolve(root, 'dist'), { recursive: true });
  writeFileSync(resolve(root, 'dist', `${base}.js`), code);
  writeFileSync(resolve(root, 'dist', `${base}.d.ts`), declaration(indexes) + extraTypes);
  writeFileSync(resolve(root, 'src', `${base}.d.ts`), declaration(indexes) + extraTypes);
  return Buffer.byteLength(code);
}

// Share traversal of records, arrays and unions. Ajv compiles each
// distinct predicate once, including formats, Unicode and array uniqueness.
function compact(document, roots, base, indexName, definitions) {
  const ajv = instance();
  ajv.addSchema(document, 'urn:kindle:contracts');
  const checks = new Map();
  const exports = {};
  function predicate(schema) {
    const key = JSON.stringify(schema);
    if (!checks.has(key)) {
      const id = checks.size;
      checks.set(key, id);
      exports['check' + id] = 'urn:kindle:predicate:' + id;
      // Maps can still reference a named contract inside additionalProperties.
      const standalone = JSON.parse(key, (field, value) =>
        field === '$ref' && value.startsWith('#/') ? 'urn:kindle:contracts' + value : value);
      ajv.addSchema(standalone, exports['check' + id]);
    }
    return checks.get(key);
  }
  const plans = Object.create(null);
  function define(name, schema) {
    if (Object.hasOwn(plans, name)) return;
    plans[name] = null;
    plans[name] = JSON.stringify(lower(schema));
  }
  function lower({ description, ...schema }) {
    const only = (...keys) => Object.keys(schema).every(key => keys.includes(key));
    if (schema.$ref && only('$ref') && schema.$ref.startsWith('#/$defs/')) {
      const name = schema.$ref.slice(8);
      define(name, document.$defs[name]);
      return name;
    }
    for (const key of ['anyOf', 'oneOf']) {
      if (schema[key] && only(key)) return { [key]: schema[key].map(lower) };
    }
    // The same leaf tests occur with hundreds of different bounds. Keep the
    // constants in the lazy plans and share the code for these exact shapes.
    // Formats, unions of types and any unfamiliar keyword still go through Ajv.
    if ((schema.type === 'string' && only('type', 'pattern', 'minLength', 'maxLength', 'enum')) ||
        (schema.type === 'integer' && only('type', 'minimum', 'maximum', 'enum'))) {
      ajv.validateSchema(schema, true);
      return schema;
    }
    if (schema.type === 'object' && schema.properties && typeof schema.additionalProperties === 'boolean' &&
        only('type', 'properties', 'required', 'additionalProperties')) {
      const properties = {};
      for (const [key, child] of Object.entries(schema.properties)) {
        if (key === '__proto__' || /[~/]/.test(key)) throw new Error('Unsupported field ' + key);
        properties[key] = lower(child);
      }
      return { properties, closed: !schema.additionalProperties, required: schema.required ?? [] };
    }
    if (schema.type === 'array' && schema.items && only('type', 'items', 'maxItems', 'minItems', 'uniqueItems')) {
      const { items, ...constraints } = schema;
      return { array: predicate(constraints), items: lower(items) };
    }
    return predicate(schema);
  }
  for (const [name, schema] of Object.entries(roots)) define(name, schema);
  const runtime = readFileSync(resolve(root, 'scripts/validator-runtime.mjs'), 'utf8');
  const code = moduleCode(ajv, exports) + runtime +
    '\nexport const ' + indexName + ' = validatorIndex(' + JSON.stringify(plans) +
    ', [' + Object.keys(exports).join(',') + '], ' + JSON.stringify(Object.keys(roots)) + ');\n';
  if (!definitions) return emit(base, code, { [indexName]: true });
  return emit(base, code + 'export const operationDefinitions = ' + JSON.stringify(definitions) + ';\n',
    { [indexName]: true },
    "export declare const operationDefinitions: Partial<typeof import('./operations.gen.js').operationDefinitions>;\n");
}

function operationSchemas() {
  const roots = {};
  for (const [name, definition] of Object.entries(operations)) {
    for (const location of ['path', 'query']) {
      const parameters = definition.parameters.filter(parameter => parameter.in === location);
      roots[name + ':' + location] = {
        type: 'object',
        additionalProperties: false,
        properties: Object.fromEntries(parameters.map(parameter => [parameter.name, parameter.schema])),
        required: parameters.filter(parameter => parameter.required).map(parameter => parameter.name),
      };
    }
    for (const parameter of definition.parameters.filter(parameter => parameter.in === 'header')) {
      roots[name + ':header:' + parameter.name] = parameter.schema;
    }
  }
  return roots;
}

const sizes = {
  v1: compact(v1Document, v1Document.$defs, 'validators-v1.gen', 'contractValidators'),
  v2: compact(v2Document, v2Document.$defs, 'validators-v2.gen', 'v2ContractValidators'),
  operations: compact(v2Document, operationSchemas(), 'validators-operations.gen', 'operationValidators'),
};
process.stdout.write(JSON.stringify(sizes) + '\n');

// Keep the common read path synchronous. Every other operation loads the
// complete catalog before it can validate inputs or start a request.
const market = new Set([
  'IF_RANKINGS', 'IF_POOL_LIST', 'IF_POOL_DETAIL', 'IF_STATS', 'IF_STATS_BATCH',
  'IF_PLATFORM', 'IF_METADATA_GET', 'IF_TRADES', 'IF_HOLDERS', 'IF_CANDLES',
  'IF_TOPIC_SNAPSHOT_READ', 'IF_CALLOUT_LIST', 'IF_LEADERBOARDS',
  // The leaderboard resolves the current cup on its first render in development.
  'IF_CUP_CURRENT',
]);
const selectMarket = entries => Object.fromEntries(Object.entries(entries)
  .filter(([name]) => market.has(name.split(':')[0])));
const definitions = selectMarket(operations);
if (Object.keys(definitions).length !== market.size) throw new Error('Unknown market operation');
compact(v2Document, selectMarket(operationSchemas()), 'validators-market.gen', 'operationValidators', definitions);
