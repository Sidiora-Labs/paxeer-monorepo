import { Box } from '@chakra-ui/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockDate from 'mockdate';
import React from 'react';

import { SettingsContextProvider } from 'lib/contexts/settings';
import { SocketProvider } from 'lib/socket/context';
import { Provider } from 'toolkit/chakra/provider';
import PaxeerXAccount from 'ui/pages/PaxeerXAccount';
import PaxeerXFeed from 'ui/pages/PaxeerXFeed';
import PaxeerXFeedMarket from 'ui/pages/PaxeerXFeedMarket';
import PaxeerXFeedUpdate from 'ui/pages/PaxeerXFeedUpdate';
import PaxeerXInference from 'ui/pages/PaxeerXInference';
import PaxeerXReceipt from 'ui/pages/PaxeerXReceipt';
import PaxeerXReceipts from 'ui/pages/PaxeerXReceipts';

import ChainDetail from './chains/ChainDetail';
import ChainsList from './chains/ChainsList';

const pages = {
  feed: PaxeerXFeed,
  market: PaxeerXFeedMarket,
  update: PaxeerXFeedUpdate,
  inference: PaxeerXInference,
  receipts: PaxeerXReceipts,
  receipt: PaxeerXReceipt,
  account: PaxeerXAccount,
  chains: ChainsList,
  chain: () => <ChainDetail id={ 7 }/>,
};

function createClient() {
  MockDate.set('2026-01-02T03:09:05Z');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  // The decoded fixture from chains/launch.spec.ts avoids any wallet or RPC dependency.
  client.setQueryData([ 'chainLaunch', 7 ], {
    token: '0x3333333333333333333333333333333333333333', tokenSymbol: 'LAUNCH',
    pool: '0x2222222222222222222222222222222222222222', feeRightId: BigInt(19), homeChainId: BigInt(125000007),
    launchBlock: BigInt(42), lastEpoch: { number: BigInt(3), amountPax: '1.234567890123456789', snapshotBlock: BigInt(88) },
  });
  return client;
}

export default function NetworkFrame({ name, mode }: { name: keyof typeof pages; mode: 'light' | 'dark' }) {
  const [ client ] = React.useState(createClient);
  const Page = pages[name];
  return (
    <Provider forcedTheme={ mode }>
      <QueryClientProvider client={ client }>
        <SocketProvider>
          <SettingsContextProvider>
            <Box bg="canvas" minH="100vh" px={{ base: 4, lg: 10 }} pb={ 8 }>
              <Box as="main" mx="auto" maxW="1360px"><Page/></Box>
            </Box>
          </SettingsContextProvider>
        </SocketProvider>
      </QueryClientProvider>
    </Provider>
  );
}
