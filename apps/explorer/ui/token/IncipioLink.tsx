import React from 'react';

import type { TokenInfo } from 'types/api/token';

import config from 'configs/app';
import { Link } from 'toolkit/chakra/link';
import { SummaryItem } from 'ui/shared/scan';

const IncipioLink = ({ token }: { token?: TokenInfo | null }) => {
  if (config.chain.id !== '125' || !token?.icon_url) {
    return null;
  }

  const address = token.address_hash.toLowerCase();
  const logo = token.icon_url.toLowerCase();
  if (!/^https:\/\/(?:gateway-next-3e4a8715\.up\.railway\.app|metadata\.kindlelaunch\.com)\/logo\//.test(logo) ||
    !logo.includes('/logo/' + address + '.')) {
    return null;
  }

  return (
    <SummaryItem label="Launchpad">
      <Link external href={ `https://launchpad.paxeer.app/coin/${ address }` }>View on incipio</Link>
    </SummaryItem>
  );
};

export default IncipioLink;
