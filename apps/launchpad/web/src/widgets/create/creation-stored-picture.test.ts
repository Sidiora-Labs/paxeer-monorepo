import { afterEach, expect, test, vi } from 'vitest';
import { accountEpoch, clearAccountSession, installAccountSession } from '../profile/account-transport';
import { closeStoredPictureService, storedPictureBytes, storedPictureService } from '@/features/metadata-media/stored-picture.test-support';
import { CreationController } from './creation-controller';
import { CreationStorage } from './creation-storage';
import { MemoryCreationStore, creationWireFixture, creationWireDraft, owner, token } from './creation-wire.fixture';

let closeFixture: (() => Promise<void>) | undefined;
afterEach(async () => {
 await closeStoredPictureService();
 await closeFixture?.();
 closeFixture = undefined;
 clearAccountSession();
 vi.useRealTimers();
});

async function launchFlowKeepsTheStoredAssetOfTheSameBytes() {
 const fixture = await creationWireFixture();
 closeFixture = fixture.close;
 const service = await storedPictureService({token,owner,pending:true});
 let reopened: CreationController | undefined;
 try {
  const draft=creationWireDraft();
  draft.description='The coin picture and details.';
  await fixture.controller.reviewDraft(draft);
  await fixture.controller.approve();
  await fixture.controller.reviewDraft(draft);
  const attempt=await fixture.controller.create();
  await fixture.controller.resume(attempt.intentId);
  installAccountSession({sessionId:crypto.randomUUID(),wallet:owner,deviceLabel:'Web browser',scopes:['account'],accessExpiresAt:new Date(Date.now()+900000).toISOString(),refreshExpiresAt:new Date(Date.now()+86400000).toISOString(),revokedAt:null},crypto.randomUUID(),accountEpoch());
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
  const uploading = fixture.controller.uploadLogo(attempt.intentId,new File([storedPictureBytes],'picture.png',{type:'image/png'}));
  await vi.waitFor(()=>expect(service.requests.filter(row=>row.method==='PUT')).toHaveLength(1));
  await vi.advanceTimersByTimeAsync(1500);
  await uploading;
  vi.useRealTimers();
  const uploaded=(await fixture.storage.history())[0];
  expect(uploaded.metadataAssetId).toBe(service.asset.assetId);
  expect(uploaded.metadataUploadId).toBe(service.asset.assetId);
  expect(uploaded.metadataUploadHash).toBe(service.asset.sha256);
  const upload=service.requests.find(row=>row.method==='PUT')!;
  expect(upload.path.endsWith(service.asset.assetId)).toBe(false);
  const reads=service.requests.filter(row=>row.method==='GET'&&row.path.includes('/assets/'));
  expect(reads).toHaveLength(1);
  expect(reads[0].path).toBe(`/v2/tokens/${token}/assets/${service.asset.assetId}`);
  expect(reads[0].idempotency).toBe(service.asset.assetId);
  fixture.controller.dispose();
  const storage: Pick<CreationStorage,keyof CreationStorage>=new MemoryCreationStore(owner,fixture.memoryStorage.database);
  const sign = vi.fn((message: string) => fixture.wallet.signMessage({account:owner,message}));
  reopened=new CreationController(fixture.adapter,storage as CreationStorage,sign);
  await reopened.publish(attempt.intentId);
  expect(sign).toHaveBeenCalledOnce();
  const saved=(await storage.history())[0];
  expect(saved.metadataAssetId).toBe(service.asset.assetId);
  expect(saved.metadataStatus).toBe('published');
  expect(JSON.parse(saved.metadataPatch!)).toMatchObject({description:draft.description,logoAssetId:service.asset.assetId});
  expect(JSON.parse(saved.metadataPublicationBody!)).toMatchObject({metadata:{logoAssetId:service.asset.assetId},uploadRefs:[service.asset.assetId]});
  const publication=service.requests.find(row=>row.method==='POST')!;
  expect(JSON.parse(publication.body.toString())).toEqual(JSON.parse(saved.metadataPublicationBody!));
  expect(service.failures).toEqual([]);
 } finally {
  reopened?.dispose();clearAccountSession();await service.close();await closeFixture?.();closeFixture=undefined;
 }
}

test(launchFlowKeepsTheStoredAssetOfTheSameBytes, launchFlowKeepsTheStoredAssetOfTheSameBytes);

test('first publication uses only the creator session and retries only an indexing miss', async () => {
  const fixture = await creationWireFixture();
  closeFixture = fixture.close;
  const service = await storedPictureService({ token, owner, pending: false });
  const original = globalThis.fetch;
  const posts: RequestInit[] = [];
  const sign = vi.fn(async () => { throw new Error('unexpected signature'); });
  const controller = new CreationController(fixture.adapter, fixture.storage as CreationStorage, sign);
  try {
    const draft = creationWireDraft();
    await fixture.controller.reviewDraft(draft);
    await fixture.controller.approve();
    await fixture.controller.reviewDraft(draft);
    const attempt = await fixture.controller.create();
    await fixture.controller.resume(attempt.intentId);
    const session = { sessionId: crypto.randomUUID(), wallet: owner, deviceLabel: 'Web browser', scopes: ['account'], accessExpiresAt: new Date(Date.now()+900000).toISOString(), refreshExpiresAt: new Date(Date.now()+86400000).toISOString(), revokedAt: null };
    const access = crypto.randomUUID();
    installAccountSession(session, access, accountEpoch());
    await fixture.controller.uploadLogo(attempt.intentId, new File([storedPictureBytes], 'picture.png', {type:'image/png'}));
    let refusal: [number, string] | undefined;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/metadata-publications') && init?.method === 'POST') {
        posts.push(init);
        if (refusal) return Response.json({ error: { code: refusal[1] } }, { status: refusal[0] });
      }
      const response = await original(input, init);
      if (!url.endsWith('/metadata')) return response;
      const value = await response.json();
      value.data.revision = value.data.token.metadataRevision = '0';
      return Response.json(value);
    };
    for (const denied of [[401,'session_expired'],[403,'creator_mismatch'],[409,'already_published']] as const) {
      refusal = [...denied];
      await expect(controller.publish(attempt.intentId)).rejects.toThrow(String(denied[0]));
      expect(controller.state.indexingPending).toBeUndefined();
    }
    refusal = [404, 'coin_not_indexed'];
    await controller.publish(attempt.intentId);
    expect(controller.state.indexingPending).toBe('metadata');
    refusal = undefined;
    await vi.waitFor(() => expect(controller.state.publicationVerified).toBe(true), {timeout:10000});
    expect(posts).toHaveLength(5);
    for (const post of posts) {
      expect(post.body).toBe(posts[0].body);
      expect(new Headers(post.headers).get('Authorization')).toBe('Bearer '+access);
    }
    expect(sign).not.toHaveBeenCalled();
    expect(service.requests.some(row => row.path.endsWith('publication-authority'))).toBe(false);
  } finally {
    globalThis.fetch = original;
    controller.dispose();
    fixture.controller.dispose();
  }
}, 30000);
