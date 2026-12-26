import React from 'react';

import type { AddressMetadataTagApi } from 'types/api/addressMetadata';

import type { TagProps } from 'toolkit/chakra/tag';
import { Tag } from 'toolkit/chakra/tag';
import EntityTagIcon from 'ui/shared/EntityTags/EntityTagIcon';
import { getTagName } from 'ui/shared/EntityTags/utils';
import HighlightedText from 'ui/shared/search/HighlightedText';

interface Props extends TagProps {
  metadata: AddressMetadataTagApi;
  searchTerm: string;
  addressHash?: string;
}

const SearchResultEntityTag = ({ metadata, searchTerm, addressHash, ...rest }: Props) => {
  const name = getTagName(metadata, addressHash);

  return (
    <Tag
      { ...rest }
      startElement={ <EntityTagIcon data={ metadata } noColors/> }
    >
      <span><HighlightedText text={ name } searchTerm={ searchTerm }/></span>
    </Tag>
  );
};

export default React.memo(SearchResultEntityTag);
