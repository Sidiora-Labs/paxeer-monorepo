import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { agentInterfaceDescription, DEPLOYMENT, launchpadPreset, TOOL_NAMES } from '../dist/index.js';

async function agentInterfaceDescribesSessionLimitsAndOwner() {
  const document = agentInterfaceDescription();
  assert.equal(document.documentVersion, 1);
  assert.deepEqual(Object.keys(document).sort(), [
    'documentVersion', 'entry', 'environment', 'limits', 'owner', 'package', 'session', 'tools',
  ]);
  const gateway = await readFile(new URL('../src/gateway.ts', import.meta.url), 'utf8');
  const paths = [...gateway.matchAll(/this\.#request\(\s*'(POST|GET)',\s*'([^']+)'/g)]
    .map(([, method, path]) => `${method} ${path}`);
  assert.ok(paths.includes(`POST ${document.session.challengePath}`));
  assert.ok(paths.includes(`POST ${document.session.verifyPath}`));
  assert.ok(paths.includes(`GET ${document.session.statePath}`));
  assert.deepEqual(document.session, {
    challengePath: '/v1/agent/auth/challenge',
    verifyPath: '/v1/agent/auth/verify',
    tokenScope: 'read',
    authorization: 'The session token permits reads only; every write requires a request signed with the agent key.',
    statePath: '/v1/agent/me',
  });
  const preset = launchpadPreset({
    ownerWallet: DEPLOYMENT.router, maxTxValueWei: '10', maxDailyValueWei: '100',
    maxApproveWei: '20', budgetCapWei: '200', expiresInSeconds: 3600,
    sellTokens: [DEPLOYMENT.quoter], rateLimitPerMinute: 30,
  });
  assert.deepEqual(document.limits, {
    policyFields: Object.keys(preset.policy),
    ruleFields: [...new Set(preset.rules.flatMap(rule => Object.keys(rule)))],
    budgetFields: Object.keys(preset.budget),
    enforcement: 'The owner sets these values, and the wallet gateway refuses calls outside them.',
  });
  assert.deepEqual(document.owner, {
    path: '/agents', actions: ['claim', 'set_limits', 'fund', 'freeze', 'sweep'],
  });
  assert.deepEqual(document.tools.map(tool => tool.name), TOOL_NAMES);
  assert.doesNotMatch(JSON.stringify(document), /https?:\/\/|0x[0-9a-fA-F]{40}|[0-9a-fA-F]{64}/);
}

test(agentInterfaceDescribesSessionLimitsAndOwner.name, agentInterfaceDescribesSessionLimitsAndOwner);
