import { Center, chakra } from '@chakra-ui/react';
import React from 'react';

import type { EntityTag } from './types';

import { getRegistryEntry } from 'lib/address/registry';
import { Image } from 'toolkit/chakra/image';
import IconSvg from 'ui/shared/IconSvg';

interface Props {
  data: EntityTag;
  addressHash?: string;
  noColors?: boolean;
}

const EntityTagIcon = ({ data, addressHash, noColors }: Props) => {

  const iconColor = (!noColors && data.meta?.textColor) || 'icon.secondary';

  // An address in the registry never loads a tag picture from an outside server.
  const registryEntry = getRegistryEntry(addressHash);

  if (registryEntry && !noColors && data.name.toLowerCase().includes(registryEntry.entity.toLowerCase())) {
    return (
      <Center position="relative" left="-1px" boxSize={ 4 } bg="#0E1A17" borderRadius="full" flexShrink={ 0 }>
        <Image boxSize={ 3 } src={ registryEntry.logo.mark } alt={ `${ registryEntry.entity } logo` }/>
      </Center>
    );
  }

  if (data.meta?.tagIcon && !noColors && !registryEntry) {
    return <Image boxSize={ 3 } src={ data.meta.tagIcon } alt={ `${ data.name } icon` }/>;
  }

  if (data.tagType === 'name') {
    return <IconSvg name="publictags" boxSize={ 3 } color={ iconColor }/>;
  }

  if (data.tagType === 'protocol' || data.tagType === 'generic') {
    return <chakra.span color={ iconColor }>#</chakra.span>;
  }

  return null;
};

export default React.memo(EntityTagIcon);
