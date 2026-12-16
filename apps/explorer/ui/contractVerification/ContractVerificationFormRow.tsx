import { chakra, GridItem } from '@chakra-ui/react';
import React from 'react';

interface Props {
  children: [React.JSX.Element, React.JSX.Element | null] | (React.JSX.Element | null);
  className?: string;
}

const ContractVerificationFormRow = ({ children, className }: Props) => {
  const firstChildren = Array.isArray(children) ? children[0] : children;
  const secondChildren = Array.isArray(children) ? children[1] : null;

  return (
    <GridItem className={ className } minW={ 0 }>
      { firstChildren }
      { secondChildren && (
        <chakra.div mt={ 1 } fontSize="sm" color="text.muted" textWrap="pretty">{ secondChildren }</chakra.div>
      ) }
    </GridItem>
  );
};

export default React.memo(chakra(ContractVerificationFormRow));
