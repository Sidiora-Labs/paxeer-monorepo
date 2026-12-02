export const SURFACE_ENV = {
  sidRate: 'NEXT_PUBLIC_PAXEER_USID_PER_PAX',
} as const;

const RATE = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,18}))?$/u;

export function readSidRate(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value || !RATE.test(value) || /^0(?:\.0+)?$/u.test(value)) return null;
  return value;
}

export function processSidRate(): string | null {
  return readSidRate(process.env.NEXT_PUBLIC_PAXEER_USID_PER_PAX);
}

export const SURFACE_FORM_WORDS = {
  address: 'Enter a valid address',
  token: 'Select a token',
  tokensLoading: 'Reading your tokens',
  tokensUnavailable: 'Tokens are not available',
  sponsoredPerTransaction: 'Chosen per transaction on the page that sends it',
  gasPerTransaction: 'Estimated on the page that sends it',
  usePreference: 'Use this',
  currentPreference: 'In use',
  name: 'Enter a name',
  nameLength: 'Use up to 32 characters',
  symbol: 'Use up to 11 letters or digits',
  tokenMetadata: 'Token details are not available',
  settlementMismatch: "This address does not match the room's settlement account",
  settlementChecking: 'Checking the settlement account',
  settlementUnavailable: 'The settlement account could not be checked. Try again.',
  noAsks: 'No unfunded asks. Choose another room to fund an ask.',
  chooseRoom: 'Choose a model and room to fund an ask',
  noEarnings: 'No earnings yet',
  enrol: 'Enrol as an inference peer to earn rewards.',
  earningsUnavailable: 'Peer earnings are not available.',
  marketsUnavailable: 'Markets are not available.',
  positionsUnavailable: 'Open positions are not available.',
  ordersUnavailable: 'Open orders are not available.',
  chooseMarket: 'Choose a market',
  choosePosition: 'Choose an open position',
  chooseOrder: 'Choose an open order',
  noMarkets: 'No markets are available',
  noPositions: 'No open positions',
  noOrders: 'No open orders',
  leverage: (max: string) => `Up to ${max}×`,
} as const;
