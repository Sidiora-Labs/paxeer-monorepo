import { chakra } from '@chakra-ui/react';
import React from 'react';

import dayjs from 'lib/date/dayjs';
import { isPaxName } from 'lib/search/displayName';
import DomainName from 'ui/shared/entities/ens/DomainName';
import HighlightedText from 'ui/shared/search/HighlightedText';

import type { AddressName } from './getAddressName';

interface Props {
  name: AddressName;
  searchTerm: string;
  suggestion?: boolean;
}

export default function SearchResultAddressName({ name: { text, domain }, searchTerm, suggestion }: Props) {
  const label = domain ? <DomainName name={ text } highlight={ searchTerm }/> : <HighlightedText text={ text } searchTerm={ searchTerm }/>;
  const count = domain?.names_count ?? 0;
  const expiry = domain?.expiry_date && !isPaxName(text) ? ` (expires ${ dayjs(domain.expiry_date).fromNow() })` : '';

  return (
    <>
      { suggestion ? <chakra.span fontWeight="medium">{ label }</chakra.span> : <span>{ label }</span> }
      { domain && (
        <chakra.span color="text.secondary">
          { domain.active === false && ' Expired' }
          { count > 1 ? ` (${ count > 39 ? '40+' : `+${ count - 1 }` })` : domain.active !== false && expiry }
        </chakra.span>
      ) }
    </>
  );
}
