import { Box, chakra } from '@chakra-ui/react';
import React from 'react';

import IconSvg from 'ui/shared/IconSvg';

const filters = {
  all: 'All Filters',
  address: 'Addresses',
  token: 'Tokens',
  metadata_tag: 'Name tags',
  public_tag: 'Labels',
};

export type Filter = keyof typeof filters;

interface Props {
  value: Filter;
  onChange: (filter: Filter) => void;
}

const SearchFilter = ({ value, onChange }: Props) => {
  const handleChange = React.useCallback((event: React.ChangeEvent<HTMLSelectElement>) => {
    onChange(event.target.value as Filter);
  }, [ onChange ]);

  return (
    <Box position="relative" flexShrink={ 0 } w="150px" h="44px">
      <chakra.select
        aria-label="Filter search suggestions"
        value={ value }
        onChange={ handleChange }
        w="full"
        h="full"
        appearance="none"
        cursor="pointer"
        pl={ 4 }
        bg="transparent"
        color="theme.text.primary._light"
        fontSize="14px"
        css={{ colorScheme: 'light' }}
      >
        { Object.entries(filters).map(([ id, label ]) => <option key={ id } value={ id }>{ label }</option>) }
      </chakra.select>
      <IconSvg
        aria-hidden
        name="arrows/east-mini"
        transform="rotate(-90deg)"
        position="absolute"
        top={ 3 }
        right={ 3 }
        boxSize={ 5 }
        pointerEvents="none"
      />
    </Box>
  );
};

export default SearchFilter;
