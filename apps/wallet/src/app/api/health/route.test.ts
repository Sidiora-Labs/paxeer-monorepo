import { expect, test } from 'vitest';
import { assertHealthRpcChainReadiness, withHealthTestFixture } from './health-test-fixture';

async function health_route_checks_the_gateway_healthz() {
  await withHealthTestFixture(async ({ state, requests, readiness }) => {
    for (const status of [200, 404, 503, 200]) {
      state.gatewayStatus = status;
      requests.length = 0;
      const response = await readiness();
      const body = await response.json();

      expect(requests.map(({ method, path }) => ({ method, path }))).toEqual([
        { method: 'POST', path: '/rpc' },
        { method: 'GET', path: '/indexer/api/health/liveness' },
        { method: 'GET', path: '/identity/auth/v1/health' },
        { method: 'GET', path: '/healthz' },
      ]);
      expect(body.checks.embeddedWallet).toEqual({
        status: status === 200 ? 'ok' : 'degraded',
        latencyMs: expect.any(Number),
      });
      expect(body.checks.embeddedWallet.latencyMs).toBeGreaterThanOrEqual(0);
      expect(body.apiVersion).toBe(status === 200 ? '0.1.0' : undefined);
      expect(Object.keys(body).sort()).toEqual(
        status === 200
          ? ['apiVersion', 'check', 'checks', 'status', 'timestamp']
          : ['check', 'checks', 'status', 'timestamp']
      );
      expect(Object.keys(body.checks).sort()).toEqual([
        'embeddedWallet',
        'indexer',
        'push',
        'rpc',
        'supabase',
      ]);
      expect(body.check).toBe('readiness');
      expect(body.status).toBe(status === 200 ? 'ok' : 'degraded');
      expect(response.status).toBe(status === 200 ? 200 : 503);
      expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }

    for (const version of ['1.4.2', '2.0.0-rc.1+build.42']) {
      state.gatewayVersion = version;
      const response = await readiness();
      const body = await response.json();

      expect(body.checks.embeddedWallet).toEqual({
        status: 'ok',
        latencyMs: expect.any(Number),
      });
      expect(body.apiVersion).toBe(version);
    }

    for (const version of ['', ' ', '1.4', 'v1.4.2', '01.4.2', '1.4.2-01', '1.4.2\n', 142, null]) {
      state.gatewayVersion = version;
      const response = await readiness();
      const body = await response.json();

      expect(body.checks.embeddedWallet).toEqual({
        status: 'degraded',
        latencyMs: expect.any(Number),
      });
      expect(body.apiVersion).toBeUndefined();
      expect(response.status).toBe(503);
    }

    state.gatewayVersion = '1.4.2';
    state.gatewayChainId = 124;
    const foreignChainResponse = await readiness();
    const foreignChainBody = await foreignChainResponse.json();
    expect(foreignChainBody.checks.embeddedWallet).toEqual({
      status: 'degraded',
      latencyMs: expect.any(Number),
    });
    expect(foreignChainBody.apiVersion).toBeUndefined();
    expect(foreignChainResponse.status).toBe(503);

    state.gatewayChainId = 125;
    state.gatewayService = 'another-service';
    const wrongServiceResponse = await readiness();
    const wrongServiceBody = await wrongServiceResponse.json();
    expect(wrongServiceBody.checks.embeddedWallet).toEqual({
      status: 'degraded',
      latencyMs: expect.any(Number),
    });
    expect(wrongServiceBody.apiVersion).toBeUndefined();
    expect(wrongServiceResponse.status).toBe(503);
  });
}

test(health_route_checks_the_gateway_healthz, health_route_checks_the_gateway_healthz);

async function health_route_rejects_a_healthy_foreign_chain() {
  await assertHealthRpcChainReadiness([{ chainId: '0x1', status: 'degraded' }]);
}

test(health_route_rejects_a_healthy_foreign_chain, health_route_rejects_a_healthy_foreign_chain);
