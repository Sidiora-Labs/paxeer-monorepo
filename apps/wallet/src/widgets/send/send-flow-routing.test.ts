import { describe, expect, test } from 'vitest';
import {
  canPlanSendEntry,
  feeShortfall,
  fill,
  isRejection,
  pagesTo,
  planSendEntry,
  recipientSections,
  selectedPortion,
  shortAddress,
} from './sendEntry';
import { sendRetryRoute } from './sendRetryRoute';
import type { SendableToken } from './useSendableTokens';

const PAX: SendableToken = {
  symbol: 'PAX',
  name: 'Paxeer',
  decimals: 18,
  balance: '10',
  balanceRaw: '10000000000000000000',
  priceUsd: '2',
};
const TOKEN_ADDRESS = '0x000000000000000000000000000000000000000A';
const USDX: SendableToken = {
  symbol: 'USDX',
  name: 'Test dollar',
  decimals: 6,
  balance: '5',
  balanceRaw: '5000000',
  address: TOKEN_ADDRESS,
  priceUsd: null,
};
const TO = '0x0000000000000000000000000000000000000002';
const context = { tokens: [PAX, USDX], activeChainId: 125, walletChainId: 125 };

describe('prefilled send entry', () => {
  test('entries without a chain need only the relevant tokens', () => {
    const waiting = { ...context, walletChainId: null };
    expect(canPlanSendEntry({ token: 'pax' }, waiting, true)).toBe(true);
    expect(canPlanSendEntry({ to: TO }, waiting, true)).toBe(false);
    expect(canPlanSendEntry({ to: TO }, waiting, false)).toBe(true);
    expect(canPlanSendEntry({ token: TOKEN_ADDRESS }, { ...waiting, tokens: [PAX] }, true)).toBe(false);
    expect(planSendEntry({ token: 'pax' }, waiting)).toMatchObject({ step: 'to', token: PAX });
  });
  test('an explicit chain still needs the wallet chain', () => {
    expect(canPlanSendEntry({ token: 'pax', chain: '125' }, { ...context, walletChainId: null }, false)).toBe(false);
    expect(canPlanSendEntry({ token: 'pax', chain: '125' }, context, false)).toBe(true);
    expect(planSendEntry({ token: 'pax', chain: '125' }, { ...context, walletChainId: 7 }).chainMismatch).toBe('125');
  });
  test('an empty entry opens on the token step', () => {
    expect(planSendEntry({}, context).step).toBe('root');
  });
  test('a chain other than the wallet and selected network stops on the token step with the chain named', () => {
    const plan = planSendEntry({ token: 'pax', to: TO, amount: '1', chain: '7' }, context);
    expect(plan).toMatchObject({ step: 'root', token: null, chainMismatch: '7', held: { to: TO, amount: '1' } });
  });
  test('an unknown token keeps the recipient and amount for after the token is chosen', () => {
    const plan = planSendEntry({ token: '0x00000000000000000000000000000000000000ff', to: TO }, context);
    expect(plan).toMatchObject({ step: 'root', token: null, held: { to: TO } });
  });
  test('a token alone opens the recipient step', () => {
    expect(planSendEntry({ token: 'pax' }, context)).toMatchObject({ step: 'to', token: PAX });
  });
  test('a token address matches without regard to case', () => {
    expect(planSendEntry({ token: TOKEN_ADDRESS.toLowerCase() }, context).token).toBe(USDX);
  });
  test('an invalid recipient stays on the recipient step with its error', () => {
    const plan = planSendEntry({ token: 'pax', to: '0x12' }, context);
    expect(plan.step).toBe('to');
    expect(plan.recipientError).toBe('Enter a valid recipient address.');
  });
  test('a valid recipient without an amount opens the amount step', () => {
    expect(planSendEntry({ token: 'pax', to: TO }, context)).toMatchObject({ step: 'to/amount', to: TO });
  });
  test('an amount over the balance opens the amount step with the balance error', () => {
    const plan = planSendEntry({ token: 'pax', to: TO, amount: '11' }, context);
    expect(plan.step).toBe('to/amount');
    expect(plan.amountError).toBe('Insufficient balance for this amount.');
  });
  test('a complete entry opens the review', () => {
    expect(planSendEntry({ token: 'pax', to: TO, amount: '1.5', chain: '125' }, context).step).toBe(
      'to/amount/review'
    );
  });
  test('each step is reached through the pages before it', () => {
    expect(pagesTo('root')).toEqual([]);
    expect(pagesTo('to/amount')).toEqual(['to', 'to/amount']);
    expect(pagesTo('to/amount/review')).toEqual(['to', 'to/amount', 'to/amount/review']);
  });
});

describe('send again', () => {
  test('a native transfer is sent again as pax on its own chain', () => {
    expect(sendRetryRoute({ chainId: 125, recipient: TO.toUpperCase().replace('0X', '0x'), amount: '1.50' })).toEqual({
      name: 'send',
      token: 'pax',
      to: TO.toLowerCase(),
      amount: '1.50',
      chain: '125',
    });
  });
  test('a token transfer names its contract, and an amount outside the link grammar is left out', () => {
    expect(
      sendRetryRoute({ chainId: 9, recipient: TO, amount: '1e3', intent: { tokenAddress: TOKEN_ADDRESS } })
    ).toEqual({ name: 'send', token: TOKEN_ADDRESS.toLowerCase(), to: TO, chain: '9' });
  });
  test('a leading or trailing point is written out', () => {
    expect(sendRetryRoute({ chainId: 1, recipient: TO, amount: '.5' }).amount).toBe('0.5');
    expect(sendRetryRoute({ chainId: 1, recipient: TO, amount: '2.' }).amount).toBe('2');
  });
});

describe('recipient lists', () => {
  const accounts = [
    { address: '0x0000000000000000000000000000000000000001', name: 'Main' },
    { address: '0x0000000000000000000000000000000000000003', name: 'Savings' },
  ];
  const recent = [{ address: '0x0000000000000000000000000000000000000003' }, { address: TO, label: 'Ana' }];
  const contacts = [{ address: TO, name: 'Ana Contact' }, { address: '0x0000000000000000000000000000000000000004', name: 'bo' }];

  test('the active account is left out and each address shows once, accounts first', () => {
    const sections = recipientSections(
      { accounts, activeAddress: accounts[0].address, recent, contacts },
      ''
    );
    expect(sections.accounts.map((entry) => entry.name)).toEqual(['Savings']);
    expect(sections.recent.map((entry) => entry.name)).toEqual(['Ana']);
    expect(sections.contacts.map((entry) => [entry.name, entry.initials])).toEqual([['bo', 'B']]);
  });
  test('the field text filters by name or address', () => {
    const sections = recipientSections({ accounts, recent, contacts }, 'ana');
    expect(sections.accounts).toEqual([]);
    expect(sections.recent.map((entry) => entry.address)).toEqual([TO]);
  });
  test('an entry without a name shows the short address with a neutral initial', () => {
    const sections = recipientSections({ accounts: [], recent: [{ address: TO }], contacts: [] }, '');
    expect(sections.recent[0]).toMatchObject({ name: shortAddress(TO), initials: '#' });
  });
});

describe('fee and amount lines', () => {
  test('the fee is compared with the PAX left after a PAX send', () => {
    expect(
      feeShortfall({ feeWei: '1000000000000000000', paxBalanceRaw: '10000000000000000000', sendsPax: true, amount: '9.5' })
    ).toEqual({ needed: '1.00', available: '0.50' });
    expect(
      feeShortfall({ feeWei: '1000000000000000000', paxBalanceRaw: '10000000000000000000', sendsPax: false, amount: '9.5' })
    ).toBeNull();
  });
  test('no comparison while the balance or the fee is unknown', () => {
    expect(feeShortfall({ feeWei: null, paxBalanceRaw: '1', sendsPax: true, amount: '1' })).toBeNull();
    expect(feeShortfall({ feeWei: '1', paxBalanceRaw: null, sendsPax: true, amount: '1' })).toBeNull();
  });
  test('a portion chip is selected only when the amount equals it', () => {
    expect(selectedPortion('2.5', PAX)).toBe(25);
    expect(selectedPortion('10', PAX)).toBe(100);
    expect(selectedPortion('3', PAX)).toBeNull();
  });
  test('a refusal by the signer is told apart from a failure', () => {
    expect(isRejection({ code: 4001 })).toBe(true);
    expect(isRejection({ name: 'UserRejectedRequestError' })).toBe(true);
    expect(isRejection(new Error('User denied transaction signature'))).toBe(true);
    expect(isRejection(new Error('insufficient funds for gas'))).toBe(false);
    expect(isRejection(null)).toBe(false);
  });
  test('wording slots are filled and unknown slots kept', () => {
    expect(fill('Send {symbol} to {name}', { symbol: 'PAX' })).toBe('Send PAX to {name}');
  });
});
