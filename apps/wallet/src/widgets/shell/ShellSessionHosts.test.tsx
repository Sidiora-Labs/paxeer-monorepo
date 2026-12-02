// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Interface } from '@/theme/interface';
import { registerShellHost, registryConfig, resetShellHosts } from './registerShellRoute';
import { ShellProvider } from './ShellProvider';
import { ShellSessionHosts } from './ShellSessionHosts';
import { useShell } from './useShell';

vi.mock('@/lib/observability', () => ({ captureError: () => 'case' }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;
let mounts = 0;

function SetupHost() {
  const shell = useShell();
  mounts += 1;
  return (
    <p data-host="account-setup" data-interface={shell.interface}>
      <input aria-label="Account name" defaultValue="Main" />
    </p>
  );
}
function Broken(): JSX.Element {
  throw new Error('host failed');
}

async function mount(iface: Interface) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={registryConfig} interface={iface}>
        <ShellSessionHosts />
        <p data-after="" />
      </ShellProvider>
    );
  });
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/');
  resetShellHosts();
  mounts = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
  resetShellHosts();
});

describe('session hosts', () => {
  for (const iface of ['phone', 'desktop'] as const) {
    it(`mounts a registered host once on the ${iface} interface`, { timeout: 5000 }, async () => {
      registerShellHost('account-setup', SetupHost);
      registerShellHost('account-setup', SetupHost);
      await mount(iface);
      const hosts = container.querySelectorAll('[data-host="account-setup"]');
      expect(hosts).toHaveLength(1);
      expect(hosts[0].getAttribute('data-interface')).toBe(iface);
    });
  }

  it(
    'mounts a host registered after the shell, and a failing host leaves the shell standing',
    { timeout: 5000 },
    async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await mount('desktop');
      expect(container.querySelector('[data-host]')).toBeNull();
      await act(async () => {
        registerShellHost('broken', Broken);
        registerShellHost('account-setup', SetupHost);
      });
      expect(container.querySelector('[data-host="account-setup"]')).not.toBeNull();
      expect(container.querySelector('[data-after]')).not.toBeNull();
      expect(mounts).toBeGreaterThan(0);
      spy.mockRestore();
    }
  );
});

it('keeps typed input when another session host registers', async () => {
  registerShellHost('account-setup', SetupHost);
  await mount('phone');
  const input = container.querySelector<HTMLInputElement>('input');
  if (!input) throw new Error('Account name is missing');
  input.value = 'Travel';
  input.focus();
  await act(async () => registerShellHost('additional-setup', SetupHost));
  expect(container.querySelector('input')).toBe(input);
  expect(input.value).toBe('Travel');
  expect(document.activeElement).toBe(input);
});
