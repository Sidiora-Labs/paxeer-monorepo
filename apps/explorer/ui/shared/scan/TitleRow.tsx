// Pass the full subject and inline actions. Supply navigation callbacks only on sequential pages.
import { Box, Flex } from '@chakra-ui/react';
import React from 'react';

import { IconButton } from 'toolkit/chakra/icon-button';
import IconSvg from 'ui/shared/IconSvg';

export interface TitleRowProps {
  kind: React.ReactNode;
  subject?: React.ReactNode;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  iconWidth?: string;
  onPrevious?: () => void;
  onNext?: () => void;
}

export default function TitleRow({ kind, subject, icon, iconWidth, actions, onPrevious, onNext }: TitleRowProps) {
  return (
    <Flex align="center" wrap="wrap" gap={ 2 } pt="24px" pb="20px" borderBottomWidth="1px" borderColor="hairline">
      { icon && (
        <Flex { ...(iconWidth ? { w: iconWidth, flexShrink: 0 } : { boxSize: '28px' }) } align="center" justify="center">
          { icon }
        </Flex>
      ) }
      <Box as="h1" fontSize="19px" fontWeight="bold" lineHeight="28px">{ kind }</Box>
      { (subject != null || actions) && (
        <Flex minW={ 0 } align="center" gap={ 1 }>
          { subject != null && <Box minW={ 0 } fontSize={{ base: '13px', lg: '15px' }} overflowWrap="anywhere">{ subject }</Box> }
          { actions }
        </Flex>
      ) }
      { (onPrevious || onNext) && (
        <Flex gap={ 1 }>
          <IconButton data-compact aria-label="Previous" variant="scan_control" boxSize="24px" disabled={ !onPrevious } onClick={ onPrevious }>
            <IconSvg name="arrows/east-mini" boxSize={ 4 }/>
          </IconButton>
          <IconButton data-compact aria-label="Next" variant="scan_control" boxSize="24px" disabled={ !onNext } onClick={ onNext }>
            <IconSvg name="arrows/east-mini" boxSize={ 4 } transform="rotate(180deg)"/>
          </IconButton>
        </Flex>
      ) }
    </Flex>
  );
}
