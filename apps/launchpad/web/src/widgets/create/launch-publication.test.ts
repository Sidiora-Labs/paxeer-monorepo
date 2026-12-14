import { expect, test, vi } from 'vitest';
import type { CreationController } from './creation-controller';
import type { LaunchAttempt } from './creation-storage';
import { continuePublication } from './launch-publication';

const auth = vi.hoisted(() => ({ wallet: '', expired: false, notify: () => {} }));
vi.mock('../profile/account-transport', () => ({
  accountSession: () => auth.wallet ? { session: { wallet: auth.wallet, accessExpiresAt: new Date(Date.now() + (auth.expired ? -1000 : 60000)).toISOString() } } : null,
  subscribeAccount: (notify: () => void) => {
    auth.notify = notify;
    return () => { auth.notify = () => {}; };
  },
}));

function setup() {
  const attempt = { intentId: 'one', creator: 'creator' } as LaunchAttempt;
  let notify = () => {};
  const controller = {
    state: { attempt, busy: false, message: '' },
    subscribe: (listener: () => void) => {
      notify = listener;
      return () => { notify = () => {}; };
    },
    uploadLogo: vi.fn().mockResolvedValue(undefined),
    publish: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn(),
  };
  const update = vi.fn();
  const image = new File(['image'], 'logo.png');
  const stop = continuePublication(controller as unknown as CreationController, attempt, image, update);
  return { controller, attempt, update, image, stop, change: () => notify() };
}

test('waits for the creator session and scanner, then publishes once across a route change', () => {
  auth.wallet = '';
  const { controller, attempt, change, image, stop } = setup();
  auth.wallet = 'other';
  auth.notify();
  expect(controller.uploadLogo).not.toHaveBeenCalled();
  auth.wallet = 'Creator';
  auth.expired = true;
  auth.notify();
  expect(controller.uploadLogo).not.toHaveBeenCalled();
  auth.expired = false;
  auth.notify();
  expect(controller.uploadLogo).toHaveBeenCalledWith('one', image);
  controller.state.busy = true;
  attempt.metadataAssetId = 'approved';
  change();
  expect(controller.publish).not.toHaveBeenCalled();
  controller.state.busy = false;
  change();
  change();
  expect(controller.publish).toHaveBeenCalledExactlyOnceWith('one');
  stop();
  expect(controller.dispose).toHaveBeenCalledOnce();
});

test('a refused publication waits for an explicit retry on the coin page', () => {
  auth.wallet = 'creator';
  const { controller, attempt, change, update, stop } = setup();
  attempt.metadataAssetId = 'approved';
  change();
  controller.state.message = 'Declined';
  change();
  auth.notify();
  expect(controller.publish).toHaveBeenCalledOnce();
  expect(update).toHaveBeenLastCalledWith('Declined', expect.any(Function));
  update.mock.lastCall![1]();
  expect(controller.publish).toHaveBeenCalledTimes(2);
  stop();
});

test('the coin page leaves a stopped controller upload for explicit retry', () => {
  auth.wallet = '';
  const { controller, change, update, stop } = setup();
  Object.assign(controller.state, { indexingPending: 'image' });
  auth.wallet = 'creator';
  change();
  expect(update).toHaveBeenLastCalledWith('Publishing picture…');
  Object.assign(controller.state, { indexingPending: undefined, message: 'Picture upload denied' });
  change();
  expect(controller.uploadLogo).not.toHaveBeenCalled();
  expect(update).toHaveBeenLastCalledWith('Picture upload denied', expect.any(Function));
  update.mock.lastCall![1]();
  expect(controller.uploadLogo).toHaveBeenCalledOnce();
  stop();
});
