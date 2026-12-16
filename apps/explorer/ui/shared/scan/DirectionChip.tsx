// Place between From and To. Omit direction outside an address context.
import { Center } from '@chakra-ui/react';
import React from 'react';

import IconSvg from 'ui/shared/IconSvg';

const tones = {
  incoming: [ 'incoming', 'incomingSoft' ],
  outgoing: [ 'outgoing', 'outgoingSoft' ],
  neutral: [ 'text.muted', 'raised' ],
};

export default function DirectionChip({ direction = 'neutral' }: { direction?: keyof typeof tones }) {
  const [ color, bg ] = tones[direction];

  return (
    <Center as="span" role="img" aria-label={ direction } boxSize="22px" rounded="full" bg={ bg } color={ color }>
      <IconSvg name="arrows/east" boxSize={ 4 }/>
    </Center>
  );
}
