import assert from 'node:assert/strict';
import { PaxeerProvider } from '../../src/provider.js';
import {
  SendTxBody,
  SendTxHeaders,
} from '../../../../services/wallet/gateway/src/schemas/tx.js';

export function embeddedSendSession(gatewayUrl: string, rpcUrl: string, token: string) {
  const sends: Array<{ status: number; body: ReturnType<typeof SendTxBody.parse> }> = [];
  const provisions: Array<{ status: number; error?: string }> = [];
  const confirmations: string[] = [];
  const provider = new PaxeerProvider({
    gatewayUrl,
    rpcUrl,
    token: () => token,
    confirm: ({ method }) => {
      assert.equal(method, 'eth_sendTransaction');
      confirmations.push(method);
      return true;
    },
    fetch: async (input, init) => {
      const url = new URL(String(input));
      let send: ReturnType<typeof SendTxBody.parse> | undefined;
      if (url.origin === new URL(gatewayUrl).origin && url.pathname === '/v1/wallet/send') {
        assert.equal(init?.method, 'POST');
        send = SendTxBody.parse(JSON.parse(String(init?.body)));
        assert.ok(!Object.hasOwn(send.tx, 'from'));
        assert.ok(
          SendTxHeaders.parse(Object.fromEntries(new Headers(init?.headers)))[
            'idempotency-key'
          ],
        );
        assert.equal(confirmations.length, sends.length + 1);
      }
      const response = await fetch(input, { ...init, signal: AbortSignal.timeout(180_000) });
      if (send) sends.push({ status: response.status, body: send });
      if (url.pathname === '/v1/wallet/provision') {
        const body = (await response.clone().json()) as { error?: string };
        provisions.push({ status: response.status, error: body.error });
      }
      return response;
    },
  });
  return { provider, sends, provisions, confirmations };
}
