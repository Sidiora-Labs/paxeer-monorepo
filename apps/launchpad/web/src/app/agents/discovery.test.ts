import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { agentInterfaceDescription, DEPLOYMENT, launchpadPreset } from '@kindle/agent-kit';
import type { launchpadAgentInterfaceDocument } from '@/core/agent-interface';
import { middleware } from '@/middleware';
import { AGENT_INTERFACE_PATH } from '@/widgets/agents/agent-connection';
import { GET } from './interface.json/route';

type InterfaceDocument = ReturnType<typeof launchpadAgentInterfaceDocument>;
const savedEnvironment = new Map<string, string | undefined>();

function environment(name: string, value: string) {
  if (!savedEnvironment.has(name)) savedEnvironment.set(name, process.env[name]);
  process.env[name] = value;
}

beforeEach(() => {
  for (const name of [
    'NEXT_PUBLIC_DATA_API_URL', 'NEXT_PUBLIC_GATEWAY_URL',
    'NEXT_PUBLIC_METADATA_API_URL', 'NEXT_PUBLIC_PNL_API_URL',
    'NEXT_PUBLIC_PAXEER_WALLET_API', 'NEXT_PUBLIC_RPC_URL',
    'NEXT_PUBLIC_RPC_URL_FALLBACK', 'NEXT_PUBLIC_PAXEER_RPC_URL',
  ]) environment(name, 'https://localhost');
  for (const name of [
    'NEXT_PUBLIC_STATS_API_URL', 'NEXT_PUBLIC_LIVESTREAM_API_URL',
    'NEXT_PUBLIC_STREAM_ORIGIN', 'NEXT_PUBLIC_PRIVATE_API_ORIGIN',
    'NEXT_PUBLIC_PRIVATE_STREAM_ORIGIN', 'NEXT_PUBLIC_WALLET_IFRAME_ORIGIN',
  ]) environment(name, '');
});

afterEach(() => {
  for (const [name, value] of savedEnvironment) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  savedEnvironment.clear();
});

async function launchpadDocumentStatesSessionLimitsAndOwner() {
  const response = GET();
  expect(response.status).toBe(200);
  const document: InterfaceDocument = await response.json();
  const description = agentInterfaceDescription();
  expect(document.documentVersion).toBe(1);
  expect(document.session).toEqual(description.session);
  expect(document.limits).toEqual(description.limits);
  expect(document.owner).toEqual(description.owner);

  const gateway = await readFile(resolve(process.cwd(), '../../../sdk/launchpad/packages/agent-kit/src/gateway.ts'), 'utf8');
  const paths = [...gateway.matchAll(/this\.#request\(\s*'(POST|GET)',\s*'([^']+)'/g)]
    .map(([, method, path]) => ({ method, path }));
  expect(paths).toContainEqual({ method: 'POST', path: document.session.challengePath });
  expect(paths).toContainEqual({ method: 'POST', path: document.session.verifyPath });
  expect(paths).toContainEqual({ method: 'GET', path: document.session.statePath });
  expect(document.session.challengePath).toBe('/v1/agent/auth/challenge');
  expect(document.session.verifyPath).toBe('/v1/agent/auth/verify');
  expect(document.session.statePath).toBe('/v1/agent/me');
  expect(document.session.tokenScope).toBe('read');
  expect(document.session.authorization).toBe('The session token permits reads only; every write requires a request signed with the agent key.');

  const preset = launchpadPreset({
    ownerWallet: DEPLOYMENT.router, maxTxValueWei: '10', maxDailyValueWei: '100',
    maxApproveWei: '20', budgetCapWei: '200', expiresInSeconds: 3600,
    sellTokens: [DEPLOYMENT.quoter], rateLimitPerMinute: 30,
  });
  expect(document.limits.policyFields).toEqual(Object.keys(preset.policy));
  expect(document.limits.ruleFields).toEqual([...new Set(preset.rules.flatMap(rule => Object.keys(rule)))]);
  expect(document.limits.budgetFields).toEqual(Object.keys(preset.budget));
  expect(document.limits.enforcement).toBe('The owner sets these values, and the wallet gateway refuses calls outside them.');
  expect(document.owner).toEqual({ path: '/agents', actions: ['claim', 'set_limits', 'fund', 'freeze', 'sweep'] });
  expect(JSON.stringify({ session: document.session, limits: document.limits, owner: document.owner }))
    .not.toMatch(/https?:\/\/|0x[0-9a-fA-F]{40}|[0-9a-fA-F]{64}|\b\d{1,3}(?:\.\d{1,3}){3}\b/);
}

async function launchpadDocumentAnswersAnotherOrigin() {
  const available = GET();
  expect(available.status).toBe(200);
  expect(available.headers.get('Access-Control-Allow-Origin')).toBe('*');
  expect(available.headers.get('Access-Control-Allow-Credentials')).toBeNull();
  expect(available.headers.get('Cache-Control')).toBe('public, max-age=300');

  environment('NEXT_PUBLIC_PAXEER_WALLET_API', 'https://user:password@localhost');
  const unavailable = GET();
  expect(unavailable.status).toBe(503);
  expect(unavailable.headers.get('Access-Control-Allow-Origin')).toBe('*');
  expect(unavailable.headers.get('Access-Control-Allow-Credentials')).toBeNull();
  expect(unavailable.headers.get('Cache-Control')).toBe('no-store');
  expect(await unavailable.json()).toEqual({ error: 'Agent interface unavailable' });

  const page = await middleware(new NextRequest('https://localhost/agents'));
  expect(page.headers.get('Access-Control-Allow-Origin')).toBeNull();
}

async function launchpadSiteTextNamesTheDocument() {
  const text = await readFile(resolve(process.cwd(), 'public/llms.txt'), 'utf8');
  const lines = text.trimEnd().split(/\r?\n/);
  const layout = await readFile(resolve(process.cwd(), 'src/app/layout.tsx'), 'utf8');
  const productName = /title: \{ default: '([^']+)'/.exec(layout)?.[1];
  expect(productName).toBeDefined();
  expect(lines[0]).toBe(productName);
  expect(lines).toContain('An agent acts for an owner within limits that the owner sets.');
  expect(lines).toContain('/agents');
  expect(lines).toContain(AGENT_INTERFACE_PATH);
  expect(lines.length).toBeLessThanOrEqual(20);
  expect(text).not.toMatch(/https?:\/\/|0x[0-9a-fA-F]{40}|\b\d{1,3}(?:\.\d{1,3}){3}\b|[<>#*`\[\]]/);

  const response = await middleware(new NextRequest('https://localhost/llms.txt'));
  expect(response.status).toBe(200);
  expect(response.headers.get('x-middleware-next')).toBe('1');
  expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  expect(response.headers.get('Location')).toBeNull();
  expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
}

test(launchpadDocumentStatesSessionLimitsAndOwner.name, launchpadDocumentStatesSessionLimitsAndOwner);
test(launchpadDocumentAnswersAnotherOrigin.name, launchpadDocumentAnswersAnotherOrigin);
test(launchpadSiteTextNamesTheDocument.name, launchpadSiteTextNamesTheDocument);
