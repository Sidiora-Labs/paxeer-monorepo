import React from 'react';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import { Link } from 'toolkit/chakra/link';
import TextAd from 'ui/shared/ad/TextAd';
import IconSvg from 'ui/shared/IconSvg';
import { TitleRow } from 'ui/shared/scan';
import TransactionSection from 'ui/txs/TransactionSection';
import TxsStats from 'ui/txs/TxsStats';
import TxsTabs from 'ui/txs/TxsTabs';

const Transactions = () => (
  <>
    <TitleRow
      kind="Transactions"
      icon={ <IconSvg name="transactions" boxSize={ 6 }/> }
      actions={ config.features.apiDocs.isEnabled && (
        <Link href={ route({ pathname: '/api-docs' }) } textStyle="sm" display="inline-flex" alignItems="center" gap={ 1 } data-page-api-entry>
          <IconSvg name="API" boxSize={ 4 }/>
          API
        </Link>
      ) }
    />
    <TextAd/>
    <TxsStats mt={ 4 }/>
    <TransactionSection>
      <TxsTabs displayMode="entity"/>
    </TransactionSection>
  </>
);

export default Transactions;
