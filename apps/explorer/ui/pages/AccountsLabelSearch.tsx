import { Stack } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import type { EntityTag as TEntityTag, EntityTagType } from 'ui/shared/EntityTags/types';

import getQueryParamString from 'lib/router/getQueryParamString';
import { TOP_ADDRESS } from 'stubs/address';
import { generateListStub } from 'stubs/utils';
import useTablePage from 'ui/addresses/useTablePage';
import AddressesLabelSearchTable from 'ui/addressesLabelSearch/AddressesLabelSearchTable';
import TextAd from 'ui/shared/ad/TextAd';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import EntityTag from 'ui/shared/EntityTags/EntityTag';
import IconSvg from 'ui/shared/IconSvg';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, Footnote, TableCard, TitleRow } from 'ui/shared/scan';

const AccountsLabelSearch = () => {

  const router = useRouter();
  const slug = getQueryParamString(router.query.slug);
  const tagType = getQueryParamString(router.query.tagType);
  const tagName = getQueryParamString(router.query.tagName);

  const { isError, isPlaceholderData, data, pagination } = useQueryWithPages({
    resourceName: 'general:addresses_metadata_search',
    filters: {
      slug,
      tag_type: tagType,
    },
    options: {
      placeholderData: generateListStub<'general:addresses_metadata_search'>(
        TOP_ADDRESS,
        50,
        {
          next_page_params: null,
        },
      ),
    },
  });

  const { items, pageSize, pagination: pager, summary } = useTablePage(data?.items, pagination, 'accounts', tagType + slug);
  const tagData: TEntityTag = {
    tagType: tagType as EntityTagType,
    slug,
    name: tagName || slug,
    ordinal: 0,
  };

  return (
    <Stack gap={ 4 } minW={ 0 }>
      <TitleRow kind="Search results" icon={ <IconSvg name="publictags" boxSize={ 6 }/> }
        subject={ <EntityTag data={ tagData } noLink/> }/>
      <TextAd/>
      { isError ? <DataFetchAlert/> : (
        <TableCard summary={ isPlaceholderData ? 'Loading accounts…' : summary } pagination={ pager } pageSize={ pageSize }>
          { items.length ? (
            <AddressesLabelSearchTable items={ items } isLoading={ isPlaceholderData }/>
          ) : <EmptyState description="No accounts match this label."/> }
        </TableCard>
      ) }
      <Footnote>These accounts share the selected label.</Footnote>
    </Stack>
  );
};

export default AccountsLabelSearch;
