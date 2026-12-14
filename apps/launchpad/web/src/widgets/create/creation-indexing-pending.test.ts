import { createHash, randomUUID } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { accountEpoch, clearAccountSession, installAccountSession } from '../profile/account-transport';
import { storedPictureBytes } from '@/features/metadata-media/stored-picture.test-support';
import { CreationController } from './creation-controller';
import type { CreationStorage, PendingImage, PendingImageStore } from './creation-storage';
import { creationWireFixture, creationWireDraft, owner, token } from './creation-wire.fixture';

/** Stands in for the browser's IndexedDB image store: rows outlive the controller, as they outlive a reload. */
class MemoryPendingImages implements PendingImageStore {
 readonly rows = new Map<string, PendingImage>();
 async save(image: PendingImage) { this.rows.set(image.intentId, structuredClone(image)); }
 async load(intentId: string) { const row = this.rows.get(intentId); return row ? structuredClone(row) : null; }
 async remove(intentId: string) { this.rows.delete(intentId); }
}

type AssetAnswer = 'gateway' | 'not_indexed' | 'approved' | 'rejected' | 415 | 422;

/** The token asset route of the metadata service: answers each PUT with the next scripted outcome. */
function assetRoute(script: AssetAnswer[]) {
 const digest = createHash('sha256').update(storedPictureBytes).digest('hex');
 const asset = { assetId: randomUUID(), ownerWallet: owner, sha256: '0x' + digest, mediaType: 'image/png', bytes: storedPictureBytes.length, state: 'approved', publicUrl: `https://images.example/approved/${digest}/512/${'b'.repeat(64)}.png` };
 const uploads: { body: Buffer; idempotency: string | null }[] = [];
 const previous = globalThis.fetch;
 const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
 const envelope = (data: unknown) => ({ data, generatedAt: new Date().toISOString(), nextCursor: null, quality: 'complete', requestId: randomUUID(), revision: null, watermark: null });
 globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://127.0.0.1');
  if (!url.pathname.startsWith(`/v2/tokens/${token}/assets/`)) return previous(input, init);
  const request = new Request(url, init);
  if (request.method !== 'PUT') throw new Error(`Unexpected asset request ${request.method} ${url.pathname}`);
  uploads.push({ body: Buffer.from(await request.arrayBuffer()), idempotency: request.headers.get('Idempotency-Key') });
  const answer = script.shift() ?? 'approved';
  if (answer === 'gateway') return json(404, { requestId: randomUUID(), code: 'NOT_FOUND', message: 'upload request could not be completed', retryable: false, fieldErrors: [] });
  if (answer === 'not_indexed') return json(404, { requestId: randomUUID(), error: { code: 'not_found' } });
  if (answer === 415) return json(415, { requestId: randomUUID(), error: { code: 'unsupported_media_type' } });
  if (answer === 422) return json(422, { requestId: randomUUID(), error: { code: 'invalid_metadata' } });
  return json(200, envelope({ asset: answer === 'rejected' ? { ...asset, state: 'rejected', publicUrl: null } : asset }));
 };
 return { asset, uploads, restore: () => { globalThis.fetch = previous; } };
}

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
 for (const step of cleanup.reverse()) await step();
 cleanup = [];
 clearAccountSession();
});

async function resolvedLaunch(images: PendingImageStore) {
 const fixture = await creationWireFixture();
 cleanup.push(fixture.close);
 fixture.controller.dispose();
 const sign = (message: string) => fixture.wallet.signMessage({ account: owner, message });
 const controller = new CreationController(fixture.adapter, fixture.storage as CreationStorage, sign, images);
 cleanup.push(() => controller.dispose());
 const draft = creationWireDraft();
 await controller.reviewDraft(draft);
 await controller.approve();
 await controller.reviewDraft(draft);
 const attempt = await controller.create();
 await controller.resume(attempt.intentId);
 installAccountSession({ sessionId: crypto.randomUUID(), wallet: owner, deviceLabel: 'Web browser', scopes: ['account'], accessExpiresAt: new Date(Date.now() + 900000).toISOString(), refreshExpiresAt: new Date(Date.now() + 86400000).toISOString(), revokedAt: null }, crypto.randomUUID(), accountEpoch());
 return { fixture, controller, attempt, sign };
}

const picture = () => new File([storedPictureBytes], 'picture.png', { type: 'image/png' });

async function imageNotIndexedRetriesWithStoredBytesAfterReload() {
 const images = new MemoryPendingImages();
 const { fixture, controller, attempt, sign } = await resolvedLaunch(images);
 const route = assetRoute(['not_indexed', 'approved']);
 cleanup.push(route.restore);

 // A 404 not_found from the asset route is a state: the call settles, nothing is thrown.
 await expect(controller.uploadLogo(attempt.intentId, picture())).resolves.toBeTruthy();
 expect(controller.state.indexingPending).toBe('image');
 expect(controller.state.phase).toBe('metadata_pending');
 expect(controller.state.message).toBe('Token created. Indexing is pending; the image upload retries automatically.');
 const stored = images.rows.get(attempt.intentId);
 expect(stored).toBeDefined();
 expect(Buffer.from(stored!.bytes).equals(storedPictureBytes)).toBe(true);
 expect(stored!.type).toBe('image/png');
 expect(stored!.contentHash).toBe(route.asset.sha256);
 expect((await fixture.storage.history())[0].metadataAssetId).toBeUndefined();
 expect(route.uploads).toHaveLength(1);

 // Reload: the page and its controller are gone, the file the user picked is gone, the stored bytes are not.
 controller.dispose();
 const reopened = new CreationController(fixture.adapter, fixture.storage as CreationStorage, sign, images);
 cleanup.push(() => reopened.dispose());
 reopened.indexingRetryMs = 20;
 await reopened.resume(attempt.intentId);
 await vi.waitFor(async () => expect((await fixture.storage.history())[0].metadataAssetId).toBe(route.asset.assetId), { timeout: 10000, interval: 20 });
 await vi.waitFor(() => expect(reopened.state.busy).toBe(false));

 expect(route.uploads).toHaveLength(2);
 for (const upload of route.uploads) expect(upload.body.equals(storedPictureBytes)).toBe(true);
 expect(reopened.state.indexingPending).toBeUndefined();
 expect(reopened.state.message).toBe('Pool image approved. Review and publish metadata with this image.');
 // The bytes are released once the image is approved.
 expect(images.rows.has(attempt.intentId)).toBe(false);
}

async function scannerRejectionStaysAnError() {
 const images = new MemoryPendingImages();
 const { controller, attempt } = await resolvedLaunch(images);
 const route = assetRoute([415, 422, 'rejected']);
 cleanup.push(route.restore);
 controller.indexingRetryMs = 20;
 for (const expected of [/\(415\)/, /\(422\)/, /Image was rejected/]) {
  await expect(controller.uploadLogo(attempt.intentId, picture())).rejects.toThrow(expected);
  expect(controller.state.indexingPending).toBeUndefined();
  expect(images.rows.has(attempt.intentId)).toBe(false);
 }
 // No retry is scheduled for a rejected image.
 await new Promise(resolve => setTimeout(resolve, 200));
 expect(route.uploads).toHaveLength(3);
}

test(imageNotIndexedRetriesWithStoredBytesAfterReload, imageNotIndexedRetriesWithStoredBytesAfterReload, 60000);
test(scannerRejectionStaysAnError, scannerRejectionStaysAnError, 60000);

test('gateway indexing misses reuse the same image operation and stop at the deadline', async () => {
 const images = new MemoryPendingImages();
 const { controller, attempt } = await resolvedLaunch(images);
 const route = assetRoute(['gateway', 'gateway', 'gateway', 'approved']);
 cleanup.push(route.restore);
 controller.indexingRetryMs = 20;
 controller.indexingWindowMs = 0;
 await controller.uploadLogo(attempt.intentId, picture());
 expect(controller.state.indexingPending).toBeUndefined();
 expect(controller.state.message).toContain('Retry');
 expect(images.rows.has(attempt.intentId)).toBe(true);
 controller.indexingWindowMs = 10000;
 await controller.retryPendingImage(attempt.intentId);
 expect(controller.state.indexingPending).toBe('image');
 await vi.waitFor(() => expect(controller.state.attempt?.metadataAssetId).toBe(route.asset.assetId), { timeout: 10000 });
 expect(route.uploads).toHaveLength(4);
 expect(new Set(route.uploads.map(upload => upload.idempotency)).size).toBe(1);
 expect(controller.state.indexingPending).toBeUndefined();
}, 60000);
