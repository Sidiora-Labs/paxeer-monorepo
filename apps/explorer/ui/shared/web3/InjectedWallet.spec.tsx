// @vitest-environment jsdom

import React from 'react';

import ConnectWalletAlert from 'ui/address/contract/methods/alerts/ConnectWalletAlert';
import ContractMethodAddressButton from 'ui/address/contract/methods/form/ContractMethodAddressButton';
import ContractMethodForm from 'ui/address/contract/methods/form/ContractMethodForm';
import useFormSubmit from 'ui/address/contract/methods/useFormSubmit';
import AdFrame from 'ui/shared/ad/AdFrame';
import { render } from 'ui/shared/layout/testWrapper';
import UserProfileDesktop from 'ui/snippets/user/UserProfileDesktop';
import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from 'vitest/lib';

import WagmiProvider from './providers/WagmiProvider';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false',
    NEXT_PUBLIC_INJECTED_WALLET: 'true',
    NEXT_PUBLIC_NETWORK_ID: '125',
  };
});
vi.mock('@reown/appkit/react', () => {
  throw new Error('Unexpected wallet service');
});
vi.mock('@reown/appkit-adapter-wagmi', () => {
  throw new Error('Unexpected wallet adapter');
});
vi.mock('@dynamic-labs/sdk-react-core', () => {
  throw new Error('Unexpected wallet service');
});
vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

function WriteForm() {
  const onSubmit = useFormSubmit({ addressHash: second });
  return (
    <ContractMethodForm
      data={{ type: 'receive', stateMutability: 'payable' }}
      attempt={ 0 }
      onSubmit={ onSubmit }
      isOpen
      onReset={ vi.fn() }
    />
  );
}

function mount(write = false) {
  const self = vi.fn();
  const view = render(
    <WagmiProvider>
      <UserProfileDesktop/>
      <ConnectWalletAlert/>
      <ContractMethodAddressButton onClick={ self }/>
      <AdFrame slot="text"/>
      { write && <WriteForm/> }
    </WagmiProvider>,
  );
  return { ...view, self };
}

it('offers Connect without accounts and explains when no wallet is installed', async() => {
  mount();
  expect(screen.getByText('Connect your wallet')).toBeTruthy();
  fireEvent.click(screen.getByText('Connect'));
  expect(await screen.findByText('No wallet was found in this browser.')).toBeTruthy();
});

const first = '0x1111111111111111111111111111111111111111';
const second = '0x2222222222222222222222222222222222222222';
const icon = 'data:image/png;base64,AA==';

type Listener = (value: unknown) => void;

function wallet() {
  const events = new Map<string, Listener>();
  const request = vi.fn(async({ method }: { method: string }) => {
    if (method === 'eth_estimateGas') return '0x5208';
    if (method === 'eth_sendTransaction') return '0x' + '1'.repeat(64);
    if (method === 'eth_chainId') return '0x7d';
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [ first ];
    throw new Error(method);
  });
  return {
    request,
    on: (event: string, callback: (value: unknown) => void) => events.set(event, callback),
    removeListener: (event: string) => events.delete(event),
    emit: (event: string, value: unknown) => events.get(event)?.(value),
  };
}

function announce(provider: ReturnType<typeof wallet>, name = 'Alpha', image = icon) {
  const info = { uuid: name, name, rdns: name.toLowerCase(), icon: image };
  fireEvent(window, new CustomEvent('eip6963:announceProvider', { detail: { info, provider } }));
}

it('lists distinct providers, ignores outside icons and keeps the frame and requests unchanged', async() => {
  const view = mount();
  const frame = view.container.querySelector('iframe')!;
  const before = frame.getAttribute('src');
  expect(before).toBe('/explorer/ad-frame/text');
  fetchMock.resetMocks();
  const a = wallet();
  const b = wallet();
  announce(a);
  announce(a);
  announce(b, 'Beta', '//external/icon.svg');
  fireEvent.click(screen.getByText('Connect your wallet'));
  const dialog = await screen.findByRole('dialog', { name: 'Connect wallet' });
  expect(Array.from(dialog.querySelectorAll('img'), image => image.src)).toEqual([ icon ]);
  expect(screen.getByText('Beta')).toBeTruthy();
  expect(a.request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Alpha'));
  expect(await screen.findByText(/Connected to/)).toBeTruthy();
  expect(b.request).not.toHaveBeenCalled();
  expect(a.request.mock.calls.map(([ call ]) => call.method)).toEqual([ 'eth_requestAccounts', 'eth_chainId' ]);
  expect(JSON.stringify(localStorage)).not.toContain(first);
  fireEvent.click(screen.getByText('Self'));
  expect(view.self).toHaveBeenCalledWith(first);
  expect(frame.getAttribute('src')).toBe(before);
  expect(fetchMock.mock.calls).toHaveLength(0);
});

it.each([ [ 4001, /declined/i ], [ -32002, /already waiting/i ] ] as const)('allows retry after %s', async(code, message) => {
  mount();
  const provider = wallet();
  provider.request.mockRejectedValueOnce({ code });
  announce(provider);
  fireEvent.click(screen.getByText('Connect'));
  fireEvent.click(await screen.findByText('Alpha'));
  expect(await screen.findByText(message)).toBeTruthy();
  fireEvent.click(screen.getByText('Alpha'));
  expect(await screen.findByText(/Connected to/)).toBeTruthy();
});

it('supports a legacy provider', async() => {
  const provider = wallet();
  vi.stubGlobal('ethereum', provider);
  mount();
  fireEvent.click(screen.getByText('Connect'));
  fireEvent.click(await screen.findByText('Browser wallet'));
  expect(await screen.findByText(/Connected to/)).toBeTruthy();
});

it('restores silently, follows wallet changes and remembers Disconnect', async() => {
  const provider = wallet();
  const view = mount();
  announce(provider);
  fireEvent.click(screen.getByText('Connect'));
  fireEvent.click(await screen.findByText('Alpha'));
  expect(await screen.findByText(/Connected to/)).toBeTruthy();
  view.unmount();
  provider.request.mockClear();
  const reloaded = mount();
  announce(provider);
  expect(await screen.findByText(/Connected to/)).toBeTruthy();
  expect(provider.request.mock.calls.map(([ call ]) => call.method)).not.toContain('eth_requestAccounts');
  act(() => provider.emit('accountsChanged', [ second ]));
  act(() => provider.emit('chainChanged', '0x1'));
  expect(screen.getByText(/ask to switch/)).toBeTruthy();
  act(() => provider.emit('chainChanged', '0x7d'));
  expect(screen.queryByText(/ask to switch/)).toBeNull();
  fireEvent.click(screen.getByText('Self'));
  expect(reloaded.self).toHaveBeenCalledWith(second);
  fireEvent.click(screen.getByLabelText('Open wallet'));
  const link = await screen.findByRole('link', { name: second });
  expect(link.getAttribute('href')).toContain('/address/' + second);
  expect(screen.getByText('Copy address')).toBeTruthy();
  fireEvent.click(screen.getByText('Disconnect'));
  reloaded.unmount();
  provider.request.mockClear();
  mount();
  announce(provider);
  expect(screen.getByText('Connect')).toBeTruthy();
  expect(provider.request).not.toHaveBeenCalled();
});

it('only estimates and sends on Write, then links to the submitted transaction', async() => {
  const provider = wallet();
  mount(true);
  announce(provider);
  fireEvent.click(screen.getByText('Connect'));
  fireEvent.click(await screen.findByText('Alpha'));
  expect(await screen.findByText(/Connected to/)).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText('uint256'), { target: { value: '123' } });
  const methods = () => provider.request.mock.calls.map(([ call ]) => call.method);
  expect(methods()).not.toContain('eth_sendTransaction');
  expect(methods()).not.toContain('eth_estimateGas');
  fetchMock.mockResponse(() => new Promise<never>(() => {}));
  fireEvent.click(screen.getByText('Write'));
  const link = await screen.findByText('View transaction details');
  expect(link.getAttribute('href')).toContain('/tx/0x' + '1'.repeat(64));
  expect(methods().filter(method => method === 'eth_sendTransaction')).toHaveLength(1);
  expect(methods()).toContain('eth_estimateGas');
  expect(provider.request).toHaveBeenCalledWith({
    method: 'eth_sendTransaction',
    params: [ expect.objectContaining({ from: first, to: second, value: '0x7b', chainId: '0x7d' }) ],
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it.each([ 'success', 'reverted' ])('shows a %s receipt with the transaction link', async(status) => {
  const { ContractMethodResultWalletClientDumb } = await import('ui/address/contract/methods/form/ContractMethodResultWalletClient');
  const settle = vi.fn();
  render(
    <ContractMethodResultWalletClientDumb
      data={{ hash: '0x1234' }}
      txInfo={{ status: 'success', data: { status }, error: null }}
      onSettle={ settle }
    />,
  );
  expect(screen.getByText(status === 'success' ? /confirmed/i : /reverted/i)).toBeTruthy();
  expect(screen.getByText('View transaction details').getAttribute('href')).toContain('/tx/0x1234');
  expect(settle).toHaveBeenCalled();
});
