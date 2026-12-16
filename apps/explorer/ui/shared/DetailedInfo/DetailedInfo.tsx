import type { GridItemProps, GridProps } from '@chakra-ui/react';
import { Box, Flex, Grid, GridItem, Text } from '@chakra-ui/react';
import React from 'react';

import { CollapsibleDetails, type CollapsibleDetailsProps } from 'toolkit/chakra/collapsible';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Hint } from 'toolkit/components/Hint/Hint';
import { INLINE_CONTROL_STYLES } from 'toolkit/utils/inlineControl';
import * as ContainerWithScrollY from 'ui/shared/ContainerWithScrollY';
import { cardSurface, ScanCardContext } from 'ui/shared/scan/context';

interface SectionProps {
  label: string;
  children: React.ReactNode;
  className?: string;
}

export const Section = ({ label, children, className }: SectionProps) => {
  const id = React.useId();
  const nested = React.useContext(ScanCardContext);
  return (
    <Box
      as="section"
      aria-labelledby={ id }
      className={ className }
      minW={ 0 }
      data-section-group={ label }
      { ...(!nested && { ...cardSurface, p: 4 }) }
      css={ nested ? { '& + [data-section-group]': { mt: 3, pt: 3, borderTopWidth: '1px', borderColor: 'hairline' } } : undefined }
    >
      <Text as="h2" id={ id } textStyle="label" color="text.muted" textTransform="uppercase" mb={ 2 }>{ label }</Text>
      <ScanCardContext.Provider value>{ children }</ScanCardContext.Provider>
    </Box>
  );
};

export const Group = ({ label, children, className, ...props }: SectionProps & Omit<GridProps, 'children'>) => (
  <Section label={ label } className={ className }>
    <Container { ...props }>{ children }</Container>
  </Section>
);

export const ITEM_VALUE_LINE_HEIGHT = { base: 'var(--chakra-spacing-7\\.5)', lg: 'var(--chakra-spacing-8)' };

const DetailGrid = ({ css, ...props }: GridProps) => (
  <Grid
    { ...props }
    columnGap={ 0 }
    rowGap={ 0 }
    templateColumns={{ base: 'minmax(0, 1fr)', lg: '336px minmax(0, 1fr)' }}
    fontSize="14.5px"
    data-detailed-info
    css={{
      ...css,
      '& > [data-detailed-info-label]': { minW: 0, pt: 2, pr: 3 },
      '& > [data-detailed-info-value]': { py: { base: 1, lg: 2 }, flexWrap: 'wrap' },
      '& > [data-detailed-info-divider]': { gridColumn: '1 / -1' },
      '& a': INLINE_CONTROL_STYLES,
    }}
  />
);

export const Container = ({ children, ...props }: GridProps) => {
  const nested = React.useContext(ScanCardContext);
  const rows = React.Children.toArray(children);
  const last = rows.at(-1);
  // Only the full-width trailing disclosure starts a new group. Inline disclosures belong to their value.
  const details = React.isValidElement<CollapsibleDetailsProps>(last) && last.type === CollapsibleDetails ? last : null;
  const surface = nested ? undefined : { ...cardSurface, p: 4 };

  return (
    <ScanCardContext.Provider value>
      <Box minW={ 0 } containerType="inline-size" containerName="detailed-info">
        <Box { ...surface }>
          <DetailGrid { ...props }>{ details ? rows.slice(0, -1) : children }</DetailGrid>
        </Box>
        { details && (
          <Box mt={ 3 } { ...surface }>
            <DetailGrid>
              <Text color="text.muted" alignSelf="center">More Details:</Text>
              { React.cloneElement(details, {
                mt: 0,
                gridColumn: 'auto',
                text: details.props.text ?? [ '+ Click to show more', '- Click to show less' ],
              }) }
            </DetailGrid>
          </Box>
        ) }
      </Box>
    </ScanCardContext.Provider>
  );
};

interface ItemLabelProps extends GridItemProps {
  hint?: React.ReactNode;
  children: React.ReactNode;
  isLoading?: boolean;
  id?: string;
  hasScroll?: boolean;
}

const ItemLabelScrollText = () => (
  <Text fontWeight="medium" color="text.secondary" textStyle="xs" className="note" textAlign="right">
    Scroll to see more
  </Text>
);

export const ItemLabel = ({ hint, children, isLoading, id, hasScroll, ...rest }: ItemLabelProps) => {
  return (
    <GridItem
      id={ id }
      minH={ ITEM_VALUE_LINE_HEIGHT }
      data-detailed-info-label
      { ...rest }
    >
      <Box w="100%" color="text.muted">
        <Flex
          columnGap={{ base: 1, lg: 2 }}
          alignItems="flex-start"
          fontWeight="normal"
          py={{ base: 1.25, lg: 1 }}
          minH={ hint ? ITEM_VALUE_LINE_HEIGHT : undefined }
        >
          <Skeleton loading={ isLoading } flexGrow={ 1 } minW={ 0 } _after={{ content: '":"' }}>
            { children }
            { hasScroll && <ItemLabelScrollText/> }
          </Skeleton>
          { hint && (
            <Box
              as="span"
              order={ -1 }
              position="relative"
              boxSize={ 5 }
              flexShrink={ 0 }
              mt="calc((1lh - var(--chakra-spacing-5)) / 2)"
              css={{ '@media (max-width: 834px)': { mx: 'calc((var(--chakra-sizes-touch-target) - var(--chakra-spacing-5)) / 2)' } }}
            >
              <Hint
                label={ hint }
                isLoading={ isLoading }
                position="absolute"
                top="50%"
                left="50%"
                transform="translate(-50%, -50%)"
              />
            </Box>
          ) }
        </Flex>
      </Box>
    </GridItem>
  );
};

interface ItemValueProps extends GridItemProps {
  children: React.ReactNode;
  multiRow?: boolean;
}

export const ItemValue = ({ children, multiRow = false, ...rest }: ItemValueProps) => {
  return (
    <GridItem
      display="flex"
      alignItems="center"
      flexWrap={ multiRow ? 'wrap' : { base: 'wrap', lg: 'nowrap' } }
      rowGap={{ base: 1, lg: 0 }}
      pl={ 0 }
      pr={{ base: 1, lg: 0 }}
      minW={ 0 }
      minH={ ITEM_VALUE_LINE_HEIGHT }
      color="text.primary"
      whiteSpace="normal"
      overflowWrap="anywhere"
      data-detailed-info-value
      data-stack-below="lg"
      css={{ '& > a': { '@media (max-width: 834px)': { marginBlock: 'calc((1lh - var(--chakra-sizes-touch-target)) / 2)' } } }}
      { ...(multiRow ? {
        lineHeight: ITEM_VALUE_LINE_HEIGHT,
      } : {}) }
      { ...rest }
    >
      { children }
    </GridItem>
  );
};

export const ItemValueWithScroll = ({ children, gradientHeight, onScrollVisibilityChange, ...rest }: ContainerWithScrollY.Props) => {
  return (
    <ItemValue position="relative" >
      <ContainerWithScrollY.default
        { ...rest }
        gradientHeight={ gradientHeight }
        onScrollVisibilityChange={ onScrollVisibilityChange }
      >
        { children }
      </ContainerWithScrollY.default>
    </ItemValue>
  );
};

export const ItemDivider = (props: GridItemProps) => {
  const { colSpan = { base: undefined, lg: 2 }, ...rest } = props;
  return (
    <GridItem
      colSpan={ colSpan }
      data-detailed-info-divider
      mt={{ base: 2, lg: 3 }}
      mb={{ base: 0, lg: 3 }}
      borderBottomWidth="var(--chakra-border-widths-1)"
      borderColor="border.divider"
      { ...rest }
    />
  );
};
