// @vitest-environment jsdom
import { act, useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellCore } from '@/widgets/shell/context';
import { DesktopOverlayLayers } from '@/widgets/shell/desktop/DesktopOverlayHost';
import { DesktopPageRegion } from '@/widgets/shell/desktop/DesktopPageRegion';
import { useDesktopScene } from '@/widgets/shell/desktop/useDesktopScene';
import {
  registerShellRoute,
  registryConfig,
  resetShellRoutes,
} from '@/widgets/shell/registerShellRoute';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShellCore } from '@/widgets/shell/useShell';
import { DURATIONS, publishNames, type NamesController } from './namesController';
import { useNamesOverlay } from './NamesParts';
import { NamesProgressPage } from './NamesProgress';
import { buildRegisterName, type NameBuild } from '@/lib/pns-build';
import { ethers } from 'ethers';
import { controllerAbi } from '@/lib/pns';
import { ConfirmSheet } from './NamesSheets';
import { useNamesHold } from './PNSWidget';

vi.mock('@/components/ui/overlay', () => ({
  Dialog: (p: {
    open: boolean;
    title: string;
    onClose(): void;
    children: ReactNode;
    footer?: ReactNode;
  }) =>
    p.open ? (
      <div role="dialog" aria-label={p.title}>
        {p.children}
        {p.footer}
      </div>
    ) : null,
  AlertDialog: () => null,
  Popover: () => null,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;
let shell: ShellCore | null = null;

/**
 * The names root as `NamesHost` runs it: one controller, published on every render and withdrawn on unmount;
 * the register dialog is the real confirm sheet. The start waits on the signer (it never answers here), so the
 * registration is busy and has no intent yet.
 */
const controller = '0x0000000000000000000000000000000000000123';
const resolver = '0x0000000000000000000000000000000000000456';
const registrationAbi = new ethers.Interface([
  ...controllerAbi,
  'function maxCommitmentAge() view returns (uint256)',
]);
class ReviewProvider extends ethers.AbstractProvider {
  override async getNetwork() {
    return ethers.Network.from(125);
  }
  override async getTransactionCount() {
    return 0;
  }
  override async call(request: ethers.TransactionRequest) {
    const call = registrationAbi.parseTransaction({ data: String(request.data) })!;
    const answers: Record<string, unknown[]> = {
      available: [true],
      rentPrice: [1n, 0n],
      minCommitmentAge: [60n],
      maxCommitmentAge: [86400n],
      makeCommitment: [ethers.id('review commitment')],
    };
    return registrationAbi.encodeFunctionResult(call.name, answers[call.name]);
  }
}
const reviewProvider = new ReviewProvider();
const prepareBuild = () =>
  buildRegisterName(
    reviewProvider,
    '0x0000000000000000000000000000000000000001',
    'surface-holder',
    DURATIONS[0].seconds
  );

function NamesRootUnderTest() {
  const [build, setBuild] = useState<NameBuild | null>(null);
  const prepareReview = useCallback(async () => {
    setBuild(await prepareBuild());
  }, []);
  const [busy, setBusy] = useState(false);
  const confirm = useNamesOverlay('pns-confirm');
  const names = {
    account: '0x0000000000000000000000000000000000000001',
    searchedLabel: 'surface-holder',
    duration: DURATIONS[0],
    search: {
      searching: false,
      result: { label: 'surface-holder', available: true, price: { total: 1n } },
    },
    registration: {
      build,
      building: false,
      prepareReview,
      intent: null,
      error: '',
      busy,
      enabled: true,
      resume: async () => undefined,
      acknowledge: () => undefined,
    },
    regStep: 'committing',
    regError: '',
    status: undefined,
    countdown: 0,
    canStart: () => !busy,
    startRegistration: async () => {
      setBusy(true);
      await new Promise<never>(() => undefined);
      return true;
    },
    setTab: () => undefined,
  } as unknown as NamesController;
  // As NamesHost: the shell holds its navigation while a name transaction is signed (an update loop before).
  useNamesHold(busy);
  useEffect(() => {
    publishNames(names);
  });
  useEffect(() => () => publishNames(null), []);
  return (
    <div data-view="names-root">
      <button type="button" data-open-confirm="" onClick={confirm.show}>
        Register
      </button>
      <ConfirmSheet names={names} overlay={confirm} />
    </div>
  );
}

function Probe() {
  const core = useShellCore();
  useLayoutEffect(() => {
    shell = core;
  });
  return null;
}

function Host() {
  const scene = useDesktopScene();
  return (
    <>
      <main>
        <DesktopPageRegion scene={scene} />
      </main>
      <DesktopOverlayLayers scene={scene} />
    </>
  );
}

const q = (selector: string) => container.querySelector(selector);
const visible = (selector: string) => {
  const el = container.querySelector(selector);
  return el !== null && el.closest('[hidden]') === null;
};
async function step(fn: () => void) {
  await act(async () => {
    const settled = new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
      setTimeout(resolve, 50);
    });
    fn();
    await settled;
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

beforeAll(() => {
  resetShellRoutes();
  registerShellRoute({
    screen: 'discover',
    kind: 'tab',
    parent: 'discover',
    component: () => <p data-view="discover" />,
  });
  registerShellRoute({
    screen: 'pns',
    kind: 'pushed',
    parent: 'discover',
    component: NamesRootUnderTest,
    pages: { register: NamesProgressPage },
  });
});

beforeEach(async () => {
  vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', controller);
  vi.stubEnv('NEXT_PUBLIC_PNS_PUBLIC_RESOLVER', resolver);
  vi.stubEnv('NEXT_PUBLIC_PNS_REVERSE_REGISTRAR', resolver);
  window.history.replaceState(null, '', '/wallet/');
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  document.documentElement.setAttribute('data-interface', 'desktop');
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={registryConfig} interface="desktop">
        <Probe />
        <Host />
      </ShellProvider>
    );
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await act(async () => root?.unmount());
  container.remove();
  shell = null;
  publishNames(null);
});

describe('the names register page on the desktop', () => {
  it('shows the pending phase after Confirm while the start waits on the signer', async () => {
    await step(() => shell!.switchTab('discover'));
    await step(() => shell!.push({ name: 'pns' }));
    await step(() => (q('[data-open-confirm]') as HTMLButtonElement).click());
    expect(q('[role="dialog"]')).not.toBeNull();
    await expect
      .poll(async () => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
        return (q('[data-names-confirm]') as HTMLButtonElement).disabled;
      })
      .toBe(false);
    await step(() => (q('[data-names-confirm]') as HTMLButtonElement).click());
    expect(q('[role="dialog"]')).toBeNull();
    expect(visible('[data-view="pns-register"]')).toBe(true);
    expect(container.textContent).not.toContain('No registration in progress');
    expect(q('[data-view="pns-register"] [data-names-step="active"]')).not.toBeNull();
    expect(q('[data-view="names-root"]')?.closest('[hidden]')).not.toBeNull();
    expect(shell!.holds).toEqual(['names']);
  });
});
