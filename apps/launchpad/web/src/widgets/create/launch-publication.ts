import { accountSession, subscribeAccount } from '../profile/account-transport';
import type { CreationController } from './creation-controller';
import type { LaunchAttempt } from './creation-storage';

// The launch survives the route transition. Reuse the controller's indexing,
// scanner and operation retries. Never repeat a declined signature automatically.
export function continuePublication(
  controller: CreationController,
  attempt: LaunchAttempt,
  image: File | undefined,
  update: (message: string, retry?: () => void) => void,
) {
  let stopped = false;
  let triedImage = false;
  let triedPublish = false;
  const retry = () => {
    triedImage = triedPublish = false;
    advance();
  };
  const advance = () => {
    if (stopped) return;
    const { busy, attempt: current, publicationVerified, indexingPending, message } = controller.state;
    if (busy || !current || current.intentId !== attempt.intentId) return;
    if (publicationVerified) {
      update('Image and details published.');
      return;
    }
    const session = accountSession();
    if (!session || session.session.wallet.toLowerCase() !== attempt.creator.toLowerCase() ||
        Date.parse(session.session.accessExpiresAt) <= Date.now()) {
      update('Sign in with the creator wallet to publish your image and details.');
      return;
    }
    if (indexingPending) {
      // resume() already owns the first upload and its retries.
      if (indexingPending === 'image') triedImage = true;
      else triedPublish = true;
      update(indexingPending === 'image' ? 'Publishing picture…' : message);
      return;
    }
    const id = attempt.intentId;
    if (!current.metadataAssetId && !current.metadataPatch) {
      if (!image || triedImage) {
        update(message || 'Image upload paused.', image ? retry : undefined);
        return;
      }
      triedImage = true;
      update('Publishing picture…');
      void controller.uploadLogo(id, image).catch(() => {});
    } else if (!triedPublish && !current.metadataEnqueuedAt) {
      triedPublish = true;
      update(message);
      void controller.publish(id).catch(() => {});
    } else {
      update(message, current.metadataEnqueuedAt ? undefined : retry);
    }
  };
  const unsubscribe = controller.subscribe(advance);
  const unsubscribeAccount = subscribeAccount(advance);
  advance();
  return () => {
    stopped = true;
    unsubscribeAccount();
    unsubscribe();
    controller.dispose();
  };
}
