import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { bounty, creator, winner } from './bounty-transaction.fixtures';
import { JudgePanel } from './judge-panel';
import type { BountySubmission, RewardAsset } from './use-bounty';

const asset: RewardAsset = { kind: 'usdl', symbol: 'USDL', decimals: 6, pending: false };

function submission(submissionId: string, authorWallet: string): BountySubmission {
  return { submissionId, bountyId: bounty.bountyId, authorWallet, body: 'Done', evidenceUrls: [], state: 'submitted', awardRaw: null } as unknown as BountySubmission;
}

// The radio inside each winner choice takes the one base focus ring from tokens.css;
// its label must not draw a second ring around it.
function winnerChoicesDrawOneFocusRing() {
  const markup = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <JudgePanel bounty={bounty} revision="7" submissions={[submission('submission-1', winner), submission('submission-2', creator)]} asset={asset} />
    </QueryClientProvider>
  );
  const tree = JSDOM.fragment(markup);
  const radios = [...tree.querySelectorAll('input[type="radio"]')];
  expect(radios).toHaveLength(2);
  for (const radio of radios) {
    const label = radio.closest('label')!;
    expect(label).not.toBeNull();
    expect(label.className).not.toMatch(/(^|\s)[^\s]*(focus|outline|ring)[^\s]*/);
    expect(radio.className).not.toMatch(/(^|\s)[^\s]*(outline-none|outline-hidden|ring)[^\s]*/);
  }
}

test(winnerChoicesDrawOneFocusRing.name, winnerChoicesDrawOneFocusRing);
