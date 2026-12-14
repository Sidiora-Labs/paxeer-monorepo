// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ProfileEditModal from './profile-edit-modal';
import { AccountApiError, uploadAccountAsset, saveExtendedProfile } from './account-transport';

const { session, saved } = vi.hoisted(() => ({
  session: { session: { wallet: '0x' + 'a'.repeat(40) } },
  saved: { avatarAssetId: '11111111-1111-4111-8111-111111111111', bannerAssetId: null, displayName: 'Sky', bio: '', revision: '1' },
}));
vi.mock('./use-account-session', () => ({ useAccountSession: () => ({ session }) }));
vi.mock('./use-profile-data', () => ({
  useOwnedAssetUrl: () => ({ url: '/previous.png' }),
  toProfileIdentity: (profile: unknown) => profile,
}));
vi.mock('./account-transport', async importOriginal => ({
  ...await importOriginal<typeof import('./account-transport')>(),
  editableExtendedProfile: async () => saved,
  uploadAccountAsset: vi.fn(),
  saveExtendedProfile: vi.fn(),
}));

const client = new QueryClient();
let root: ReturnType<typeof createRoot>;
const save = () => Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Save changes')!;
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<QueryClientProvider client={client}><ProfileEditModal open onClose={vi.fn()} onSaved={vi.fn()} /></QueryClientProvider>));
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function pick(file = new File(['image'], 'picture.png', { type: 'image/png' })) {
  const input = document.querySelector('#profile-edit-avatarAssetId')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
}
function previous(message: string) {
  expect(document.body.textContent).toContain(message);
  expect(document.querySelector('img[alt="Avatar preview"]')?.getAttribute('src')).toBe('/previous.png');
  expect(save().disabled).toBe(true);
  expect(saveExtendedProfile).not.toHaveBeenCalled();
}

it.each([
  [403, 'The upload was refused'],
  [413, 'no larger than 6 MiB'],
  [415, 'Choose a valid still PNG'],
  [422, 'Choose an image up to 8192'],
  [503, 'We could not upload your image'],
] as const)('keeps the saved picture for HTTP %i', async (status, message) => {
  vi.mocked(uploadAccountAsset).mockRejectedValueOnce(new AccountApiError(status, 'FAILED'));
  await pick();
  previous(message);
});
it('explains the limits before picking and refuses invalid files locally', async () => {
  expect(document.body.textContent).toContain('8192 pixels per side and 20 megapixels');
  await pick(new File(['text'], 'text.txt', { type: 'text/plain' }));
  previous('Choose a valid still PNG');
  await pick(new File([new Uint8Array(6291457)], 'large.png', { type: 'image/png' }));
  previous('no larger than 6 MiB');
  expect(uploadAccountAsset).not.toHaveBeenCalled();
});
it.each([
  ['quarantined', 'under review'],
  ['rejected', 'was rejected'],
  ['approved', 'was approved but could not be displayed'],
] as const)('keeps the saved picture when %s bytes cannot be shown', async (state, message) => {
  vi.mocked(uploadAccountAsset).mockImplementationOnce(async (ownerWallet, assetId) => ({
    assetId, ownerWallet, sha256: '', mediaType: 'image/png', bytes: 5, state, publicUrl: state === 'approved' ? '/broken.png' : null,
  }));
  await pick();
  if (state === 'approved') {
    expect(save().disabled).toBe(true);
    act(() => { document.querySelector('img[src="/broken.png"]')!.dispatchEvent(new Event('error')); });
  }
  previous(message);
});
