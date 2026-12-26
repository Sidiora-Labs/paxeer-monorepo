import { chakra, Stack } from '@chakra-ui/react';
import BigNumber from 'bignumber.js';
import React from 'react';

import { currencyUnits } from 'lib/units';
import { TOP_ADDRESS } from 'stubs/address';
import { generateListStub } from 'stubs/utils';
import { Button } from 'toolkit/chakra/button';
import { ZERO } from 'toolkit/utils/consts';
import { saveAsCsv } from 'toolkit/utils/file';
import AddressesTable from 'ui/addresses/AddressesTable';
import { getAddressBalance } from 'ui/addresses/AddressesTableItem';
import useTablePage from 'ui/addresses/useTablePage';
import TextAd from 'ui/shared/ad/TextAd';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import IconSvg from 'ui/shared/IconSvg';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, Footnote, TableCard, TitleRow } from 'ui/shared/scan';

const BALANCE_ACCURACY = 3;

const Accounts = () => {
  const placeholderData = React.useMemo(() => generateListStub<'general:addresses'>(
    TOP_ADDRESS,
    50,
    {
      next_page_params: {
        fetched_coin_balance: '42',
        hash: '0x99f0ec06548b086e46cb0019c78d0b9b9f36cd53',
        items_count: 50,
      },
      total_supply: '0',
    },
  ), []);
  const { isError, isPlaceholderData, data, pagination } = useQueryWithPages({
    resourceName: 'general:addresses',
    options: {
      placeholderData,
    },
  });

  const { items, pageStartIndex, summary, pageSize, pagination: pager } = useTablePage(data?.items, pagination, 'accounts');
  const totalSupply = React.useMemo(() => {
    return BigNumber(data?.total_supply || '0');
  }, [ data?.total_supply ]);

  const handleDownloadClick = React.useCallback(() => {
    const hasPercentage = !totalSupply.eq(ZERO);

    const headerRows = [
      '#',
      'Address',
      'Name tag',
      `Balance ${ currencyUnits.ether }`,
      ...(hasPercentage ? [ 'Percentage' ] : []),
      'Txn count',
    ];

    const dataRows = items.map((item, index) => {
      const balance = getAddressBalance(item);

      return [
        String(pageStartIndex + index),
        item.hash,
        (item.public_tags ?? []).map((tag) => tag.display_name).join(' '),
        balance.toFixed(),
        ...(hasPercentage ? [ balance.div(totalSupply).multipliedBy(100).dp(8).toFixed() ] : []),
        String(item.transactions_count),
      ];
    });

    saveAsCsv(headerRows, dataRows, `top-accounts-page-${ pager.page }.csv`);
  }, [ items, pageStartIndex, pager.page, totalSupply ]);

  const title = totalSupply.eq(ZERO) ?
    summary :
    `${ summary } (${ totalSupply.dp(BALANCE_ACCURACY).toFormat() } ${ currencyUnits.ether })`;

  const note = items.length > 0 ?
    `Showing ${ items.length.toLocaleString() } accounts ranked by balance` :
    undefined;

  const actions = (
    <Button
      variant="scan_control"
      size="sm"
      onClick={ handleDownloadClick }
      disabled={ isPlaceholderData || items.length === 0 }
      data-accounts-download
    >
      <IconSvg name="files/csv" boxSize={ 5 }/>
      <chakra.span ml={ 1 }>Download Page Data</chakra.span>
    </Button>
  );

  return (
    <Stack gap={ 4 } minW={ 0 }>
      <TitleRow kind="Top Accounts" icon={ <IconSvg name="profile" boxSize={ 6 }/> }/>
      <TextAd/>
      { isError ? <DataFetchAlert/> : (
        <TableCard historical={ !isPlaceholderData && !isError }
          summary={ isPlaceholderData ? 'Loading accounts…' : title } note={ !isPlaceholderData && note }
          actions={ items.length ? actions : undefined } pagination={ pager } pageSize={ pageSize }>
          { items.length ? (
            <AddressesTable items={ items } totalSupply={ totalSupply } pageStartIndex={ pageStartIndex } isLoading={ isPlaceholderData }/>
          ) : <EmptyState description="There are no accounts."/> }
        </TableCard>
      ) }
      <Footnote>Accounts are ranked by balance. Percentage shows each account’s share of the total supply.</Footnote>
    </Stack>
  );
};

export default Accounts;
