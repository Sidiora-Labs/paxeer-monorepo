// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, test, vi } from 'vitest';
import {
  BRIDGE_EVENTS,
  LAYERX_BRIDGE_PRECOMPILE,
  abiSelector,
  bridgeOutCall,
} from '@sidioralabs/layerx-sdk/browser';
import { bridge } from '@sidioralabs/paxeer-wallet';
import { formatUnits, parseTransaction } from 'viem';
import { bridgePortfolio } from './test/portfolio';
import { BridgeForm, BridgeView } from './BridgeView';
import { RecordedBridgeChain } from './test/recordedReceipts';
import { mount } from '@/account/test/render';
import { useWallet, WalletProvider } from '@/wallet/WalletProvider';
import {
  SurfaceChain,
  selectOption,
  fieldError,
  click,
  expectedField,
  mountSurface,
  text,
  typeInto,
  until,
  nodeReceiptVectors,
  type Mounted,
} from './test/chain';

let chain: SurfaceChain;
let mounted: Mounted | null = null;

beforeEach(() => {
  chain = new SurfaceChain();
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  document.documentElement.removeAttribute('data-interface');
  localStorage.clear();
});

describe('BridgeView', () => {
  async function bridge_view_shows_the_receipted_rung_and_events_from_the_sequencer_receipt() {
    const result = await proveBridgeRung((container) => {
      expect(text(container, '[data-role="rung"]')).toBe('receipted');
    });
    expect(result.rung).toBe('receipted');
  }

  test(
    bridge_view_shows_the_receipted_rung_and_events_from_the_sequencer_receipt.name,
    bridge_view_shows_the_receipted_rung_and_events_from_the_sequencer_receipt
  );

  it('bridge_view_bridges_out_through_the_module_and_shows_the_decoded_event', async () => {
    const entry = nodeReceiptVectors().find(({ id }) => id === 'V1-layerxbridge-bridge-out');
    if (!entry) throw new Error('no producer BridgeOut receipt');
    const decoded = bridge(chain).decodeEvent(entry.receiptJson.logs[0]!);
    const fixture = {
      chain: String(decoded.fields.chain),
      asset: String(decoded.fields.asset),
      amount: String(decoded.fields.amount),
      recipient: String(decoded.fields.recipient),
    };
    const vector = {
      fields: Object.fromEntries(
        Object.entries(decoded.fields).map(([key, value]) => [key, String(value)])
      ),
    };
    mounted = await mountSurface(
      chain,
      <BridgeForm sidRate={null} />,
      await bridgePortfolio(chain.address, fixture.asset)
    );
    const { container } = mounted;

    await typeInto(container, 'chain', fixture.chain);
    await selectOption(container, 'asset', fixture.asset);
    await typeInto(container, 'amount', formatUnits(BigInt(fixture.amount), 18));
    await typeInto(container, 'recipient', fixture.recipient);
    const send = () => container.querySelector<HTMLButtonElement>('[data-action="send"]');
    await until(() => send()?.disabled === false, 'send enabled');
    await click(send(), 'send');
    await until(
      () => container.querySelector('[data-role="sent"], [data-role="send-error"]') !== null,
      'receipt'
    );
    expect(text(container, '[data-role="send-error"]')).toBe('');
    expect(text(container, '[data-role="status"]')).toBe('confirmed');

    const expected = bridgeOutCall(
      BigInt(fixture.chain),
      fixture.asset,
      BigInt(fixture.amount),
      fixture.recipient
    );
    expect(chain.sent).toEqual([
      { from: chain.address, to: LAYERX_BRIDGE_PRECOMPILE, data: expected.data, value: '0x0' },
    ]);
    expect(
      chain.sent[0]?.data.startsWith(abiSelector('bridgeOut(uint64,address,uint256,address)'))
    ).toBe(true);
    expect(chain.sent[0]?.data).toBe(
      bridge(chain).bridgeOut(
        BigInt(fixture.chain),
        fixture.asset,
        BigInt(fixture.amount),
        fixture.recipient
      ).data
    );

    expect(text(container, '[data-role="hash"]')).toBe(entry.receiptJson.txHash);
    expect(text(container, '[data-role="rung"]')).toBe(entry.receiptJson.rung);
    expect(chain.methods).toContain('px_getReceiptKeys');
    expect(chain.methods).toContain('eth_getRawTransactionByHash');
    const spec = BRIDGE_EVENTS.find((candidate) => candidate.name === 'BridgeOut');
    if (!spec) throw new Error('no BridgeOut spec');
    const event = container.querySelector('[data-event="BridgeOut"]');
    expect(event).not.toBeNull();
    for (const [name, value] of Object.entries(vector.fields)) {
      expect(event?.querySelector(`[data-field="${name}"]`)?.textContent).toBe(
        expectedField(spec, name, value)
      );
    }
  });
});

async function bridge_validates_recipient_and_uses_selected_token_precision() {
  const entry = nodeReceiptVectors().find(({ id }) => id === 'V1-layerxbridge-bridge-out')!;
  const decoded = bridge(chain).decodeEvent(entry.receiptJson.logs[0]!);
  const portfolio = await bridgePortfolio(chain.address, String(decoded.fields.asset));
  const six = portfolio.token_holdings.find((token) => token.decimals === 6)!;
  const requests = vi.spyOn(chain, 'request');
  mounted = await mountSurface(chain, <BridgeForm sidRate={null} />, portfolio);
  const { container } = mounted;
  expect(container.querySelector('[name="decimals"]')).toBeNull();
  expect(container.querySelector('input[name="asset"]')).toBeNull();
  await selectOption(container, 'asset', six.contract_address);
  expect(container.textContent).toContain(six.symbol);
  expect(container.querySelector('[data-ui="token-logo"]')).not.toBeNull();
  await typeInto(container, 'chain', String(decoded.fields.chain));
  await typeInto(container, 'amount', '1.5');
  await typeInto(container, 'recipient', 'invalid');
  expect(fieldError(container, 'recipient')).toBe('Enter a valid address');
  const send = () => container.querySelector<HTMLButtonElement>('[data-action="send"]');
  expect(send()?.disabled).toBe(true);
  expect(container.querySelector('[data-role="build-error"]')).toBeNull();
  expect(chain.sent).toEqual([]);
  await typeInto(container, 'recipient', String(decoded.fields.recipient));
  await until(() => send()?.disabled === false, 'valid bridge recipient');
  expect(fieldError(container, 'recipient')).toBe('');
  await click(send(), 'bridge six-decimal token');
  const expected = bridge(chain).bridgeOut(
    BigInt(String(decoded.fields.chain)),
    six.contract_address,
    1_500_000n,
    String(decoded.fields.recipient)
  );
  expect(requests.mock.calls.map(([request]) => request)).toContainEqual({
    method: 'paxeer_sendTransactionReceipted',
    params: [
      {
        from: chain.address,
        to: expected.to,
        data: expected.data,
        value: '0x0',
        type: '0x2',
        chainId: '0x7d',
      },
    ],
  });
  requests.mockRestore();
}
test(
  bridge_validates_recipient_and_uses_selected_token_precision.name,
  bridge_validates_recipient_and_uses_selected_token_precision
);

async function proveBridgeRung(observe?: (container: HTMLDivElement) => void) {
  const chain = new RecordedBridgeChain();
  const log = chain.recording.receiptJson.logs?.[0];
  if (!log) throw new Error('No recorded bridge log');
  const asset = String(bridge(chain).decodeEvent(log).fields.asset);
  const mounted = await mountSurface(
    chain,
    <BridgeForm sidRate={null} />,
    await bridgePortfolio(chain.address, asset)
  );
  const { container } = mounted;
  try {
    const log = chain.recording.receiptJson.logs?.[0];
    if (!log) throw new Error('No recorded bridge log');
    const decoded = bridge(chain).decodeEvent(log);
    const expected = bridge(chain).bridgeOut(
      BigInt(String(decoded.fields.chain)),
      String(decoded.fields.asset),
      BigInt(String(decoded.fields.amount)),
      String(decoded.fields.recipient)
    );
    expect(expected.data).toBe(parseTransaction(chain.recording.rawTransaction).data);
    await typeInto(container, 'chain', String(decoded.fields.chain));
    await selectOption(container, 'asset', String(decoded.fields.asset));
    await typeInto(container, 'amount', formatUnits(BigInt(String(decoded.fields.amount)), 18));
    await typeInto(container, 'recipient', String(decoded.fields.recipient));
    const send = () => container.querySelector<HTMLButtonElement>('[data-action="send"]');
    await until(() => send()?.disabled === false, 'send enabled');
    await click(send(), 'send');
    await until(
      () => container.querySelector('[data-role="sent"], [data-role="send-error"]') !== null,
      'receipted bridge result'
    );
    expect(
      chain.methods.filter((method) => method === 'paxeer_sendTransactionReceipted')
    ).toHaveLength(1);
    expect(chain.methods).not.toContain('eth_sendTransaction');
    expect(chain.methods).not.toContain('eth_getTransactionReceipt');
    expect(chain.methods).toContain('px_getReceiptKeys');
    expect(chain.methods).toContain('eth_getRawTransactionByHash');
    expect(container.querySelector('[data-role="send-error"]')).toBeNull();
    expect(text(container, '[data-role="status"]')).toBe('confirmed');
    expect(text(container, '[data-role="rung"]')).toBe('receipted');
    expect(chain.sent).toEqual([
      { from: chain.address, to: LAYERX_BRIDGE_PRECOMPILE, data: expected.data, value: '0x0' },
    ]);
    expect(text(container, '[data-role="hash"]')).toBe(chain.recording.receiptJson.txHash);
    expect(text(container, '[data-role="hash"]')).toMatch(/^0x[0-9a-f]{64}$/);
    const event = container.querySelector('[data-event="BridgeOut"]');
    expect(event).not.toBeNull();
    for (const [name, value] of Object.entries(decoded.fields))
      expect(event?.querySelector(`[data-field="${name}"]`)?.textContent).toBe(String(value));
    observe?.(container);
    return {
      hash: text(container, '[data-role="hash"]'),
      rung: text(container, '[data-role="rung"]'),
    };
  } finally {
    await mounted.unmount();
  }
}
describe.each(['phone', 'desktop'] as const)('Bridge availability on %s', (iface) => {
  beforeEach(() => {
    document.documentElement.setAttribute('data-interface', iface);
    localStorage.clear();
  });

  it('shows one unavailable sentence without a form for a connected wallet', async () => {
    mounted = await mountSurface(chain, <BridgeView sidRate={null} />);
    const { container } = mounted;
    const surface = container.querySelector('section[aria-label="Bridge"]');
    expect(surface?.textContent).toBe('Bridging is currently unavailable.');
    expect(surface?.querySelectorAll('p')).toHaveLength(1);
    expect(surface?.querySelector('[data-role="bridge-unavailable"]')).not.toBeNull();
    expect(surface?.querySelector('[role="status"]')?.textContent).toBe(
      'Bridging is currently unavailable.'
    );
    expect(surface?.querySelector('[data-role="not-connected"]')).toBeNull();
    expect(surface?.querySelector('[data-surface-form], input, select, button')).toBeNull();
    expect(surface?.querySelector('[data-role="preview"], [data-fee-choice], [data-role="sent"]')).toBeNull();
    expect(chain.sent).toEqual([]);
    expect(chain.calls).toEqual([]);
  });

  it('restores the connection prompt when the wallet signs out with Bridge open', async () => {
    function BridgeWithSignOut() {
      const { signOut } = useWallet();
      return (
        <>
          <BridgeView sidRate={null} />
          <button type="button" data-action="sign-out" onClick={() => void signOut()}>
            Sign out
          </button>
        </>
      );
    }

    mounted = await mountSurface(chain, <BridgeWithSignOut />);
    const { container } = mounted;
    expect(text(container, '[data-role="bridge-unavailable"]')).toBe(
      'Bridging is currently unavailable.'
    );
    await click(container.querySelector('[data-action="sign-out"]'), 'Sign out');
    await until(
      () => container.querySelector('[data-role="not-connected"]') !== null,
      'Bridge connection prompt'
    );
    expect(text(container, '[data-role="not-connected"]')).toBe('Connect a wallet to use Bridge');
    expect(container.querySelector('[data-role="bridge-unavailable"]')).toBeNull();
    expect(container.querySelector('section[aria-label="Bridge"] [role="status"]')).toBeNull();
    expect(container.querySelector('[data-surface-form], input, select, [data-action="send"]')).toBeNull();
    expect(chain.sent).toEqual([]);
    expect(chain.calls).toEqual([]);
  });

  it('shows not-connected before unavailable when no wallet is connected', async () => {
    mounted = await mount(
      <WalletProvider config={null} identity={null}>
        <BridgeView sidRate={null} />
      </WalletProvider>
    );
    const { container } = mounted;
    expect(text(container, '[data-role="not-connected"]')).toBe('Connect a wallet to use Bridge');
    expect(container.querySelector('[data-role="bridge-unavailable"]')).toBeNull();
    expect(container.querySelector('[data-surface-form], input, select, [data-action="send"]')).toBeNull();
    expect(container.querySelector('a')?.textContent).toBe('Go to wallet');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/');
  });
});
