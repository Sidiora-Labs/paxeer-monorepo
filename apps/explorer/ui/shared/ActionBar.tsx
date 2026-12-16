import { Flex, chakra } from '@chakra-ui/react';
import React from 'react';

import { useIsSticky } from 'toolkit/hooks/useIsSticky';

import { ScanCardContext } from './scan/context';

type Props = {
  children: React.ReactNode;
  className?: string;
  showShadow?: boolean;
};

export const ACTION_BAR_HEIGHT_DESKTOP = 62;
export const ACTION_BAR_HEIGHT_MOBILE = 62;

const ActionBar = ({ children, className, showShadow }: Props) => {
  const nested = React.useContext(ScanCardContext);
  const ref = React.useRef<HTMLDivElement>(null);
  const isSticky = useIsSticky(ref, 5);

  if (!React.Children.toArray(children).filter(Boolean).length) {
    return null;
  }

  return (
    <Flex
      className={ className }
      backgroundColor={ nested ? 'transparent' : 'surface' }
      minH={ nested ? undefined : '62px' }
      py={ nested ? 0 : 3 }
      px={ nested ? 0 : 4 }
      fontSize="14.5px"
      justifyContent="space-between"
      alignItems="center"
      flexWrap="wrap"
      columnGap={ 3 }
      rowGap={ 2 }
      width="100%"
      position="sticky"
      top={ 0 }
      transitionProperty="top,box-shadow,background-color,color"
      transitionDuration="normal"
      zIndex={{ base: 'sticky2', lg: 'docked' }}
      boxShadow={{
        base: isSticky ? 'md' : 'none',
        lg: isSticky && showShadow ? 'action_bar' : 'none',
      }}
      ref={ ref }
      data-action-bar
    >
      { children }
    </Flex>
  );
};

export default chakra(ActionBar);
