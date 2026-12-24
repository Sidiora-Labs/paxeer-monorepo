import type { NextPage } from 'next';
import React from 'react';

import PageNextJs from 'nextjs/PageNextJs';

import ExchangeWallets from 'ui/pages/ExchangeWallets';

const Page: NextPage = () => <PageNextJs pathname="/exchange-wallets"><ExchangeWallets/></PageNextJs>;

export default Page;
