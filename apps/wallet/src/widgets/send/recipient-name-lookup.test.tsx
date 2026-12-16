// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { LocaleProvider } from '@/providers/LocaleProvider';
import type { SendFlow } from './SendFlowProvider';
import { RecipientStep } from './steps/RecipientStep';

let flow: Pick<
  SendFlow,
  'recipientLabel' | 'recipientError' | 'notice' | 'setRecipient' | 'setRecipientError' | 'push'
> & {
  state: Pick<SendFlow['state'], 'context' | 'accounts' | 'scanError'> & {
    form: Pick<SendFlow['state']['form'], 'to'>;
  };
};
let view: Mounted | null;
const push = vi.fn();
const fetchIndexer = vi.fn<typeof fetch>();
const recipient = `0x${'44'.repeat(20)}`;

vi.mock('./SendFlowProvider', () => ({
  useSendFlow: () => flow,
  CHAIN_MISMATCH: 'chain mismatch',
  SCANNER_OVERLAY: 'scanner',
}));
vi.mock('@/widgets/shell/useShell', () => ({
  useFrameInfo: () => ({ isTop: true }),
  useShell: () => ({ location: {}, interface: 'desktop' }),
  useShellHeader: () => {},
}));
vi.mock('@/widgets/shell/ShellPinnedActions', () => ({
  ShellPinnedActions: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/QrScanner', () => ({ QrScanner: () => null }));

function Recipient({ initial = 'alice.pax' }: { initial?: string }) {
  const [to, setTo] = useState(initial);
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  flow = {
    state: { context: 'account:125', form: { to }, accounts: [], scanError: '' },
    recipientLabel: label,
    recipientError: error,
    notice: '',
    setRecipient: (address: string, name = '') => {
      setTo(address);
      setLabel(name);
      setError('');
    },
    setRecipientError: setError,
    push,
  };
  return (
    <LocaleProvider>
      <RecipientStep />
    </LocaleProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', `0x${'11'.repeat(20)}`);
  vi.stubEnv('NEXT_PUBLIC_PNS_PUBLIC_RESOLVER', `0x${'22'.repeat(20)}`);
  vi.stubEnv('NEXT_PUBLIC_PNS_REVERSE_REGISTRAR', `0x${'33'.repeat(20)}`);
  vi.stubEnv('NEXT_PUBLIC_PNS_API_BASE', '/wallet/api/pns');
  vi.stubGlobal('fetch', fetchIndexer);
  fetchIndexer.mockReset();
  push.mockReset();
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function lookup() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350);
  });
}

async function edit(text: string) {
  await act(async () => {
    const field = view!.query<HTMLTextAreaElement>('#send-recipient')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test.each(['transport', 'service', 'unconfigured indexer'] as const)(
  'a %s failure has a plain lookup error',
  async (failure) => {
    if (failure === 'transport')
      fetchIndexer.mockRejectedValue(new Error('Internal transport detail'));
    else if (failure === 'service')
      fetchIndexer.mockResolvedValue(new Response(null, { status: 503 }));
    else
      fetchIndexer.mockResolvedValue(
        Response.json({ error: { code: 'name_service_not_configured' } }, { status: 503 })
      );
    view = await mount(<Recipient />);
    await lookup();
    expect(view.container.textContent).toContain('The name could not be looked up. Try again.');
    expect(view.container.textContent).not.toContain('No address found for this name');
    expect(view.container.textContent).not.toContain('Internal transport detail');
    expect(view.query<HTMLButtonElement>('[data-recipient-next]')!.disabled).toBe(true);
    expect(flow.state.form.to).toBe('alice.pax');
    expect(push).not.toHaveBeenCalled();
  }
);

test.each(['absent', 'no address', 'zero address'] as const)(
  'a lookup miss (%s) is distinct from failure',
  async (kind) => {
    fetchIndexer.mockResolvedValue(
      kind === 'absent'
        ? new Response(null, { status: 404 })
        : Response.json({
            name: 'alice.pax',
            ...(kind === 'zero address'
              ? { resolved_address: { hash: `0x${'00'.repeat(20)}` } }
              : {}),
          })
    );
    view = await mount(<Recipient />);
    await lookup();
    expect(view.container.textContent).toContain('No address found for this name');
    expect(view.container.textContent).not.toContain('The name could not be looked up.');
    expect(view.query<HTMLButtonElement>('[data-recipient-next]')!.disabled).toBe(true);
  }
);

test.each(['invalid JSON', 'invalid body', 'invalid address'] as const)(
  'a malformed lookup response (%s) shows a failure instead of a miss',
  async (kind) => {
    fetchIndexer.mockResolvedValue(
      kind === 'invalid JSON'
        ? new Response('{')
        : Response.json(kind === 'invalid body' ? [] : { resolved_address: { hash: '0x1234' } })
    );
    view = await mount(<Recipient />);
    await lookup();
    expect(view.container.textContent).toContain('The name could not be looked up. Try again.');
    expect(view.container.textContent).not.toContain('No address found for this name');
    expect(flow.state.form.to).toBe('alice.pax');
    expect(view.query<HTMLButtonElement>('[data-recipient-next]')!.disabled).toBe(true);
    expect(push).not.toHaveBeenCalled();
  }
);

test.each(['none', 'partial'] as const)(
  'names stay off with %s configuration without a lookup',
  async (configuration) => {
    vi.stubEnv('NEXT_PUBLIC_PNS_REVERSE_REGISTRAR', undefined);
    if (configuration === 'none') {
      vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', undefined);
      vi.stubEnv('NEXT_PUBLIC_PNS_PUBLIC_RESOLVER', undefined);
    }
    view = await mount(<Recipient />);
    await lookup();
    expect(fetchIndexer).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain(
      'Names are not available. Enter an address instead.'
    );
    expect(view.query<HTMLButtonElement>('[data-recipient-next]')!.disabled).toBe(true);
    await edit(recipient);
    expect(view.container.textContent).not.toContain('Names are not available.');
    await view.click('[data-recipient-next]');
    expect(push).toHaveBeenCalledExactlyOnceWith('to/amount');
  }
);

test('a configured name resolves and permits the amount step', async () => {
  fetchIndexer.mockResolvedValue(
    Response.json({ name: 'alice.pax', resolved_address: { hash: recipient } })
  );
  view = await mount(<Recipient />);
  await lookup();
  expect(flow.state.form.to).toBe(recipient);
  expect(flow.recipientLabel).toBe('alice.pax');
  expect(view.query<HTMLButtonElement>('[data-recipient-next]')!.disabled).toBe(false);
  await view.click('[data-recipient-next]');
  expect(push).toHaveBeenCalledExactlyOnceWith('to/amount');
  expect(fetchIndexer).toHaveBeenCalledExactlyOnceWith('/wallet/api/pns/api/v1/domains/alice.pax');
});

test.each(['resolve', 'reject'] as const)(
  'an obsolete lookup cannot %s over the edited recipient',
  async (outcome) => {
    let resolve!: (response: Response) => void;
    let reject!: (error: Error) => void;
    fetchIndexer.mockReturnValue(
      new Promise<Response>((yes, no) => {
        resolve = yes;
        reject = no;
      })
    );
    view = await mount(<Recipient />);
    await lookup();
    expect(fetchIndexer).toHaveBeenCalledOnce();
    await edit(recipient);
    await act(async () => {
      if (outcome === 'reject') reject(new Error('Connection failed'));
      else resolve(Response.json({ resolved_address: { hash: `0x${'55'.repeat(20)}` } }));
    });
    expect(flow.state.form.to).toBe(recipient);
    expect(view.container.textContent).not.toContain('The name could not be looked up.');
    expect(view.query<HTMLButtonElement>('[data-recipient-next]')!.disabled).toBe(false);
  }
);

test('editing a failed name clears its error and allows a new lookup', async () => {
  fetchIndexer.mockRejectedValueOnce(new Error('Connection failed'));
  fetchIndexer.mockResolvedValueOnce(Response.json({ resolved_address: { hash: recipient } }));
  view = await mount(<Recipient />);
  await lookup();
  expect(view.container.textContent).toContain('The name could not be looked up.');
  await edit('bob.pax');
  expect(view.container.textContent).not.toContain('The name could not be looked up.');
  await lookup();
  expect(flow.state.form.to).toBe(recipient);
  expect(flow.recipientLabel).toBe('bob.pax');
});
