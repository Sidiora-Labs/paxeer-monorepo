import React from 'react';
import { renderToString } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { V2ContractTypes } from '@kindle/sdk';
import { USDL_ADDRESS } from '@/core/network/contracts';
import { shortAddress } from '@/utils/format';
import { rewardAmountWords, rewardProgramTitle, rewardPrograms } from './reward-disclosure';
import { RewardCard } from './rewards-view';

type Reward = V2ContractTypes['Reward'];
const anotherAsset = '0x1111111111111111111111111111111111111111';
const reward: Reward = {
  rewardId: 'creator:1',
  programId: 'creator_fees',
  wallet: anotherAsset,
  assetAddress: USDL_ADDRESS,
  claimableRaw: '135000',
  claimedRaw: '0',
  earnedRaw: '135000',
  sourcePosition: null,
};

function bodyText(markup: string): string {
  return markup.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
}

function reward_program_title_is_plain() {
  const other = rewardPrograms.find(program => program.type === 'other')!;
  for (const [id, title] of [
    ['creator_fees', 'Creator fees'],
    ['creator-fees', 'Creator fees'],
    ['referral', 'Referrals'],
    ['cashback', 'Cashback'],
    ['weekly_trading_cup', 'Weekly trading cup'],
    ['weekly-trading-cup', 'Weekly trading cup'],
    ['', other.title],
    ['---___ ', other.title],
  ]) {
    expect(rewardProgramTitle(id)).toBe(title);
    expect(rewardProgramTitle(id)).not.toContain('_');
  }
  for (const program of rewardPrograms) {
    expect(rewardProgramTitle(program.type)).toBe(program.title);
  }
}
test(reward_program_title_is_plain.name, reward_program_title_is_plain);

function reward_amounts_of_the_quote_token_read_in_usdl() {
  for (const address of [USDL_ADDRESS.toLowerCase(), `0x${USDL_ADDRESS.slice(2).toUpperCase()}`]) {
    expect(rewardAmountWords(address, '135000', '0')).toEqual({
      usdl: true,
      claimable: '0.135 USDL',
      claimed: '0 USDL',
    });
    expect(rewardAmountWords(address, '1234567890000', '135000')).toEqual({
      usdl: true,
      claimable: '1,234,567.89 USDL',
      claimed: '0.135 USDL',
    });
    expect(rewardAmountWords(address, '1', '1000000')).toEqual({
      usdl: true,
      claimable: '0.000001 USDL',
      claimed: '1 USDL',
    });
  }
}
test(reward_amounts_of_the_quote_token_read_in_usdl.name, reward_amounts_of_the_quote_token_read_in_usdl);

function reward_amounts_of_another_asset_stay_raw() {
  expect(anotherAsset.toLowerCase()).not.toBe(USDL_ADDRESS.toLowerCase());
  expect(rewardAmountWords(anotherAsset, '135000', '0')).toEqual({
    usdl: false,
    claimable: '135000',
    claimed: '0',
  });
  expect(rewardAmountWords(anotherAsset, '12345678901234567890', '42')).toEqual({
    usdl: false,
    claimable: '12345678901234567890',
    claimed: '42',
  });
}
test(reward_amounts_of_another_asset_stay_raw.name, reward_amounts_of_another_asset_stay_raw);

function reward_card_of_the_quote_token_reads_plain() {
  const claims: Reward[] = [];
  const onClaim = (row: Reward) => { claims.push(row); };
  const markup = renderToString(<RewardCard reward={reward} headingLevel={2} claimBlocked={false} onClaim={onClaim} />);
  const text = bodyText(markup);
  expect(markup).toMatch(/<h2\b[^>]*>Creator fees<\/h2>/);
  expect(markup).toContain('data-reward-id="creator:1"');
  expect(markup).toMatch(/<caption\b[^>]*>Reward amounts in USDL<\/caption>/);
  expect(markup).toContain('>0.135 USDL</td>');
  expect(markup).toContain('>0 USDL</td>');
  expect(markup).toMatch(/<dt\b[^>]*>Paid in<\/dt>/);
  expect(markup).toContain('>USDL</span>');
  expect(text).toContain('Claimable');
  expect(text).not.toMatch(/creator_fees|135000|smallest unit|\bCoin\b/);
  expect(markup).toMatch(/<button\b[^>]*><span\b[^>]*>Claim<\/span><\/button>/);
  expect(markup).not.toMatch(/<button\b[^>]*\sdisabled=/);

  const blocked = renderToString(<RewardCard reward={reward} headingLevel={3} claimBlocked onClaim={onClaim} />);
  expect(blocked).toMatch(/<h3\b[^>]*>Creator fees<\/h3>/);
  expect(blocked).toMatch(/<button\b[^>]*disabled=""[^>]*><span\b[^>]*>Claim<\/span><\/button>/);
  expect(claims).toEqual([]);
}
test(reward_card_of_the_quote_token_reads_plain.name, reward_card_of_the_quote_token_reads_plain);

function reward_card_of_another_asset_keeps_the_raw_form() {
  const claims: Reward[] = [];
  const onClaim = (row: Reward) => { claims.push(row); };
  const otherReward: Reward = { ...reward, assetAddress: anotherAsset };
  const markup = renderToString(<RewardCard reward={otherReward} headingLevel={3} claimBlocked={false} onClaim={onClaim} />);
  expect(markup).toMatch(/<h3\b[^>]*>Creator fees<\/h3>/);
  expect(markup).toContain('data-reward-id="creator:1"');
  expect(markup).toContain('>135000</td>');
  expect(markup).toContain('>0</td>');
  expect(bodyText(markup)).toContain("Reward amounts in the coin's smallest unit");
  expect(bodyText(markup)).toContain("Amounts are shown in the coin's smallest unit");
  expect(markup).toMatch(/<dt\b[^>]*>Coin<\/dt>/);
  expect(markup).toContain(`aria-label="${anotherAsset}"`);
  expect(bodyText(markup)).toContain(shortAddress(anotherAsset));
  expect(bodyText(markup)).not.toMatch(/creator_fees|USDL|Paid in/);
  expect(markup).not.toMatch(/<button\b[^>]*\sdisabled=/);

  const zero = renderToString(<RewardCard reward={{ ...otherReward, claimableRaw: '0' }} headingLevel={2} claimBlocked={false} onClaim={onClaim} />);
  expect(bodyText(zero)).toContain('Nothing to claim');
  expect(zero).not.toContain('<button');
  expect(claims).toEqual([]);
}
test(reward_card_of_another_asset_keeps_the_raw_form.name, reward_card_of_another_asset_keeps_the_raw_form);

test('cashback ledger distinguishes funded and paid amounts without offering a creator claim', async () => {
  const { CashbackAward } = await import('./cashback-ledger');
  const html = renderToString(<CashbackAward row={{ ...reward, programId: 'cashback', rewardId: 'cashback:abc', claimedRaw: '2000000', earnedRaw: '2135000' }} />);
  expect(bodyText(html)).toMatch(/Funded\s+0.135 USDL.*Paid\s+2 USDL/);
  expect(html).not.toContain('<button');
});

test('automatic payouts separate the latest payment, review and waiting amounts exactly', async () => {
  const { PayoutDetails } = await import('./payout-summary');
  const summary = { fundedRaw: '135000', pendingReviewRaw: '1', paidRaw: '2000001', lastPaidRaw: '1000001', settlement: { available: true } };
  const html = renderToString(<PayoutDetails summary={summary} />);
  const words = bodyText(html);
  expect(words).toMatch(/automatically.*Waiting for payout\s+0.135 USDL.*In review\s+0.000001 USDL.*Paid out\s+2.000001 USDL.*Last payout\s+1.000001 USDL/);
  expect(html).not.toMatch(/<button|<a /);
  const paused = renderToString(<PayoutDetails summary={{ ...summary, lastPaidRaw: null, settlement: { available: false } }} />);
  expect(paused).toContain('Payouts are not open yet');
  expect(paused).toContain('No payout yet');
});

test('operator and empty creator rows offer no claim action', () => {
  for (const row of [{ ...reward, claimableRaw: '0' }, { ...reward, programId: 'cashback' }, { ...reward, programId: 'referral' }]) {
    expect(renderToString(<RewardCard reward={row} headingLevel={2} claimBlocked={false} onClaim={() => undefined} />)).not.toContain('<button');
  }
});

test('recent claims sit outside the amounts row with newest transaction first', () => {
  const first = '0x' + 'a'.repeat(64);
  const last = '0x' + 'b'.repeat(64);
  const html = renderToString(<RewardCard reward={reward} headingLevel={2} claimBlocked={false} onClaim={() => undefined}
    payments={[{transactionHash:first,amountRaw:'1'}, {transactionHash:last,amountRaw:'175500'}]} />);
  expect(html).toContain('</article><details');
  expect(html).toContain('0.1755 USDL');
  expect(html).toContain('0.000001 USDL');
  expect(html.indexOf('/tx/'+last)).toBeGreaterThan(0);
  expect(html.indexOf('/tx/'+first)).toBeGreaterThan(html.indexOf('/tx/'+last));
});

test('automatic rewards keep accrued, payable and paid separate and link only the verified transaction', async () => {
  const { PayoutDetails } = await import('./payout-summary');
  const lastPaidTx = '0x' + 'b'.repeat(64);
  const amounts = { fundedRaw: '2000000', paidRaw: '1000001', pendingReviewRaw: '0', lastPaidRaw: '1000001', lastPaidTx };
  for (const accrued of [{ accruedRaw: '3000001' }, { eligibleRaw: '3000001' }]) {
    for (const reason of ['paused', 'waiting for funding', '']) {
      const html = renderToString(<PayoutDetails summary={{ ...amounts, ...accrued, settlement: { available: !reason, reason } }} />);
      expect(bodyText(html)).toMatch(/Earned\s+3.000001 USDL.*Payable\s+2 USDL.*Paid\s+1.000001 USDL/);
      expect(bodyText(html)).not.toContain('Not paid');
      expect(html.toLowerCase()).toContain(reason || 'automatically');
      expect(html).toContain('/tx/' + lastPaidTx);
      expect(html).not.toContain('<button');
    }
  }
  const unfunded = { ...amounts, accruedRaw: '5500002', pendingReviewRaw: '500000', settlement: { available: false, reason: 'waiting for funding' } };
  const short = bodyText(renderToString(<PayoutDetails summary={unfunded} />));
  expect(short).toContain('New rewards are not being paid right now');
  expect(short).not.toContain('automatically');
  expect(short).toMatch(/Paid\s+1.000001 USDL.*Not paid\s+2.000001 USDL.*days without funding/);
  expect(bodyText(renderToString(<PayoutDetails summary={unfunded} compact />))).not.toContain('days without funding');
  const invalid = renderToString(<PayoutDetails summary={{ ...amounts, lastPaidTx: 'invalid', settlement: { available: true } }} />);
  expect(invalid).not.toContain('<a ');
});
