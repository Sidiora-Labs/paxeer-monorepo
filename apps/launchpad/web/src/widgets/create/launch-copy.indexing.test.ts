import { expect, test } from 'vitest';
import { KnownPurchaseNotSubmittedError } from './creation-adapters';
import { plainLaunchError, plainLaunchStatus } from './launch-copy';

const draftChanged = 'Draft changed while reads were pending. Review again.';
const imageNotFound = 'Image service unavailable or image rejected (404). Token remains created.';
const detailsNotSaved = 'Canonical metadata is not indexed yet. Token remains created, metadata pending.';
const firstBuyNotSent = 'Purchase was blocked before submission.';

/** Copy that sends the user back to an action. */
const RETRY = /try again|retry|press .* again/i;

function plainLaunchErrorDraftChanged() {
  const copy = plainLaunchError(new Error(draftChanged));
  expect(copy).toBe('Your coin details changed while we checked them. Review them and create again');
  expect(copy).not.toMatch(/saved draft|start fresh/i);
}

function plainLaunchErrorImageNotIndexed() {
  const copy = plainLaunchError(new Error(imageNotFound));
  expect(copy).toBe('Your coin is live. Its image is added once the coin is indexed, this can take a few minutes');
  expect(copy).not.toMatch(RETRY);
}

function plainLaunchErrorDetailsNotIndexed() {
  const copy = plainLaunchError(new Error(detailsNotSaved));
  expect(copy).toBe('Your coin is live. Its details are saved once the coin is indexed, this can take a few minutes');
  expect(copy).not.toMatch(RETRY);
}

function plainLaunchErrorFirstBuyNotSent() {
  const expected = "Your first buy wasn't sent and nothing left your wallet. Get a new quote to buy";
  expect(plainLaunchError(new Error(firstBuyNotSent))).toBe(expected);
  expect(plainLaunchError(new KnownPurchaseNotSubmittedError(firstBuyNotSent, new Error('blocked')))).toBe(expected);
}

function plainLaunchStatusIndexingPending() {
  const lines = [
    plainLaunchStatus('Token created. Indexing is pending; the image upload retries automatically.'),
    plainLaunchStatus('Token created. Indexing is pending; metadata publication retries automatically.'),
    plainLaunchStatus('Token created. Indexing is taking longer than usual; reopen this launch later to finish.'),
  ];
  expect(lines).toEqual([
    'Your coin is live. Its image uploads as soon as the coin is indexed',
    'Your coin is live. Its details save as soon as the coin is indexed',
    'Your coin is live. Indexing is taking longer than usual, come back to this page later to finish',
  ]);
  for (const line of lines) expect(line).not.toMatch(RETRY);
}

test(plainLaunchErrorDraftChanged, plainLaunchErrorDraftChanged);
test(plainLaunchErrorImageNotIndexed, plainLaunchErrorImageNotIndexed);
test(plainLaunchErrorDetailsNotIndexed, plainLaunchErrorDetailsNotIndexed);
test(plainLaunchErrorFirstBuyNotSent, plainLaunchErrorFirstBuyNotSent);
test(plainLaunchStatusIndexingPending, plainLaunchStatusIndexingPending);
