// Embedded in each standalone module. Parse only the definitions a value visits.
export function validatorIndex(plans, checks, names) {
  const cache = new Map();
  const patterns = new Map();
  function plan(name) {
    if (!cache.has(name)) cache.set(name, JSON.parse(plans[name]));
    return cache.get(name);
  }

  function visit(node, value, path, schema, errors) {
    if (typeof node === 'string') return visit(plan(node), value, path, '#', errors);
    if (typeof node === 'number') {
      const check = checks[node];
      if (!check(value)) {
        for (const error of check.errors) {
          errors.push({ ...error, instancePath: path + error.instancePath, schemaPath: schema + error.schemaPath.slice(1) });
        }
      }
      return;
    }
    const fail = (keyword, params, message) =>
      errors.push({ instancePath: path, schemaPath: schema + '/' + keyword, keyword, params, message });
    if (node.type) {
      // Match Ajv allErrors order, including bounds on fractional numbers.
      const integer = node.type === 'integer';
      if (integer ? !Number.isInteger(value) : typeof value !== 'string') {
        fail('type', { type: node.type }, 'must be ' + node.type);
      }
      if (node.enum && !node.enum.includes(value)) {
        fail('enum', { allowedValues: node.enum }, 'must be equal to one of the allowed values');
      }
      if (integer) {
        if (!Number.isFinite(value)) return;
        if (value > node.maximum) fail('maximum', { comparison: '<=', limit: node.maximum }, 'must be <= ' + node.maximum);
        if (value < node.minimum) fail('minimum', { comparison: '>=', limit: node.minimum }, 'must be >= ' + node.minimum);
        return;
      }
      if (typeof value !== 'string') return;
      if (node.maxLength !== undefined || node.minLength !== undefined) {
        // JSON Schema counts Unicode code points, including unpaired surrogates.
        let length = 0;
        for (let i = 0; i < value.length; length++) i += value.codePointAt(i) > 0xffff ? 2 : 1;
        if (length > node.maxLength) fail('maxLength', { limit: node.maxLength }, 'must NOT have more than ' + node.maxLength + ' characters');
        if (length < node.minLength) fail('minLength', { limit: node.minLength }, 'must NOT have fewer than ' + node.minLength + ' characters');
      }
      if (node.pattern !== undefined) {
        if (!patterns.has(node.pattern)) patterns.set(node.pattern, new RegExp(node.pattern, 'u'));
        if (!patterns.get(node.pattern).test(value)) fail('pattern', { pattern: node.pattern }, 'must match pattern "' + node.pattern + '"');
      }
      return;
    }
    if (node.properties) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        fail('type', { type: 'object' }, 'must be object');
        return;
      }
      for (const key of node.required) {
        if (value[key] === undefined) fail('required', { missingProperty: key }, "must have required property '" + key + "'");
      }
      if (node.closed) for (const key in value) {
        if (!Object.hasOwn(node.properties, key)) fail('additionalProperties', { additionalProperty: key }, 'must NOT have additional properties');
      }
      for (const key of Object.keys(node.properties)) {
        if (value[key] !== undefined) visit(node.properties[key], value[key], path + '/' + key, schema + '/properties/' + key, errors);
      }
      return;
    }
    if (node.array !== undefined) {
      visit(node.array, value, path, schema, errors);
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) visit(node.items, value[i], path + '/' + i, schema + '/items', errors);
      }
      return;
    }
    const keyword = node.anyOf ? 'anyOf' : 'oneOf';
    const start = errors.length;
    const passing = [];
    for (const [i, branch] of node[keyword].entries()) {
      const before = errors.length;
      visit(branch, value, path, schema + '/' + keyword + '/' + i, errors);
      if (before === errors.length) {
        passing.push(i);
        if (node.anyOf || passing.length > 1) break;
      }
    }
    if (passing.length === 1) errors.length = start;
    else if (node.anyOf) fail(keyword, {}, 'must match a schema in anyOf');
    else fail(keyword, { passingSchemas: passing.length ? passing : null }, 'must match exactly one schema in oneOf');
  }

  const index = Object.create(null);
  for (const name of names) {
    index[name] = function validate(value) {
      const errors = [];
      visit(plan(name), value, '', '#', errors);
      validate.errors = errors.length ? errors : null;
      return !errors.length;
    };
  }
  return Object.freeze(index);
}
