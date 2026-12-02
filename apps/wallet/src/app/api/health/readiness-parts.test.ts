import { expect, test } from 'vitest';
import {
  HEALTH_IDENTITY_KEY,
  REQUIRED_HEALTH_PARTS,
  withHealthTestFixture,
} from './health-test-fixture';

async function readiness_reports_push_as_off_and_stays_ready_when_no_push_key_is_set() {
  await withHealthTestFixture(async ({ readiness }) => {
    const configuredResponse = await readiness();
    const configuredBody = await configuredResponse.json();
    expect(configuredResponse.status).toBe(200);
    expect(configuredBody.status).toBe('ok');
    expect(configuredBody.checks.push).toEqual({ status: 'ok', latencyMs: expect.any(Number) });

    delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    const response = await readiness();
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.status).toBe('ok');
    expect(body.checks.push).toEqual({ status: 'off', latencyMs: expect.any(Number) });
    for (const part of REQUIRED_HEALTH_PARTS) expect(body.checks[part].status).toBe('ok');
    expect(body.check).toBe('readiness');
    expect(body.apiVersion).toBe('0.1.0');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
}

test(
  readiness_reports_push_as_off_and_stays_ready_when_no_push_key_is_set,
  readiness_reports_push_as_off_and_stays_ready_when_no_push_key_is_set
);

async function readiness_reports_push_as_degraded_with_the_code_200_when_one_push_key_is_set() {
  await withHealthTestFixture(async ({ readiness }) => {
    for (const key of ['NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY']) {
      delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      delete process.env.VAPID_PRIVATE_KEY;
      process.env[key] = 'health-route-fixture-push';
      const response = await readiness();
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.status).toBe('degraded');
      expect(body.checks.push).toEqual({ status: 'degraded', latencyMs: expect.any(Number) });
      for (const part of REQUIRED_HEALTH_PARTS) expect(body.checks[part].status).toBe('ok');
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
  });
}

test(
  readiness_reports_push_as_degraded_with_the_code_200_when_one_push_key_is_set,
  readiness_reports_push_as_degraded_with_the_code_200_when_one_push_key_is_set
);

async function readiness_answers_503_when_a_required_part_fails() {
  await withHealthTestFixture(async ({ state, readiness }) => {
    delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    for (const failedPart of REQUIRED_HEALTH_PARTS) {
      state.failingPart = failedPart;
      const response = await readiness();
      const body = await response.json();
      expect(response.status).toBe(503);
      expect(body.status).toBe('degraded');
      expect(body.checks.push.status).toBe('off');
      for (const part of REQUIRED_HEALTH_PARTS) {
        expect(body.checks[part]).toEqual({
          status: part === failedPart ? 'degraded' : 'ok',
          latencyMs: expect.any(Number),
        });
      }
    }
  });
}

test(
  readiness_answers_503_when_a_required_part_fails,
  readiness_answers_503_when_a_required_part_fails
);

async function readiness_reads_the_health_of_the_read_interface_under_the_base_of_the_read_route() {
  await withHealthTestFixture(async ({ readBase, requests, outgoingUrls, readiness }) => {
    const { READ_UPSTREAM_BASE, READ_UPSTREAM_HEALTH_PATH } = await import('@/lib/read-upstream');
    expect(READ_UPSTREAM_BASE).toBe(readBase);
    expect(READ_UPSTREAM_HEALTH_PATH).toBe('/api/health/liveness');
    const response = await readiness();
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.checks.indexer).toEqual({ status: 'ok', latencyMs: expect.any(Number) });
    expect(outgoingUrls).toContain(`${readBase}/api/health/liveness`);
    expect(requests.filter(({ path }) => path?.startsWith('/indexer'))).toEqual([
      { method: 'GET', path: '/indexer/api/health/liveness', body: '', apikey: undefined },
    ]);
  });
}

test(
  readiness_reads_the_health_of_the_read_interface_under_the_base_of_the_read_route,
  readiness_reads_the_health_of_the_read_interface_under_the_base_of_the_read_route
);

async function readiness_sends_the_public_key_to_the_sign_in_provider() {
  await withHealthTestFixture(async ({ origin, requests, readiness }) => {
    const unauthenticatedResponse = await fetch(`${origin}/identity/auth/v1/health`);
    expect(unauthenticatedResponse.status).toBe(401);
    await unauthenticatedResponse.text();
    requests.length = 0;

    const response = await readiness();
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.checks.supabase.status).toBe('ok');
    expect(requests.filter(({ path }) => path === '/identity/auth/v1/health')).toEqual([
      { method: 'GET', path: '/identity/auth/v1/health', body: '', apikey: HEALTH_IDENTITY_KEY },
    ]);

    const otherKey = 'health-route-other-public-key';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = otherKey;
    requests.length = 0;
    const rejectedResponse = await readiness();
    const rejectedBody = await rejectedResponse.json();
    expect(rejectedResponse.status).toBe(503);
    expect(rejectedBody.status).toBe('degraded');
    expect(rejectedBody.checks.supabase).toEqual({
      status: 'degraded',
      latencyMs: expect.any(Number),
    });
    expect(requests.filter(({ path }) => path === '/identity/auth/v1/health')).toEqual([
      { method: 'GET', path: '/identity/auth/v1/health', body: '', apikey: otherKey },
    ]);
    for (const part of ['rpc', 'indexer', 'embeddedWallet', 'push']) {
      expect(rejectedBody.checks[part].status).toBe('ok');
    }
  });
}

test(
  readiness_sends_the_public_key_to_the_sign_in_provider,
  readiness_sends_the_public_key_to_the_sign_in_provider
);

async function readiness_requests_no_address_without_an_origin() {
  await withHealthTestFixture(async ({ origin, readBase, requests, outgoingUrls, readiness }) => {
    const { PAXEER_CONFIG } = await import('@/lib/constants');
    expect(PAXEER_CONFIG.portfolioApiBase).toBe('/wallet/api/wallet');
    const response = await readiness();
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.status).toBe('ok');
    expect(outgoingUrls).toEqual([
      `${origin}/rpc`,
      `${readBase}/api/health/liveness`,
      `${origin}/identity/auth/v1/health`,
      `${origin}/healthz`,
    ]);
    expect(requests).toHaveLength(4);
    for (const url of outgoingUrls) {
      expect(url).toMatch(/^https?:\/\/[^/]+\//);
      expect(new URL(url).origin).toBe(origin);
    }
  });
}

test(
  readiness_requests_no_address_without_an_origin,
  readiness_requests_no_address_without_an_origin
);
