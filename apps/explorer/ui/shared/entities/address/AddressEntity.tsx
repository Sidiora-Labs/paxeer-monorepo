import { Box, Flex, chakra, VStack } from '@chakra-ui/react';
import React from 'react';

import type { AddressParam } from 'types/api/addressParams';

import { route } from 'nextjs/routes';

import { toBech32Address } from 'lib/address/bech32';
import { getRegistryEntry, isProductEntry } from 'lib/address/registry';
import useIncipioPools from 'lib/address/useIncipioPools';
import { useAddressHighlightContext } from 'lib/contexts/addressHighlight';
import { useMultichainContext } from 'lib/contexts/multichain';
import { useSettingsContext } from 'lib/contexts/settings';
import { isolatedName } from 'lib/search/displayName';
import { legacyNamesEnabled } from 'lib/search/paxNames';
import { Image } from 'toolkit/chakra/image';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tooltip } from 'toolkit/chakra/tooltip';
import * as EntityBase from 'ui/shared/entities/base/components';
import DomainName from 'ui/shared/entities/ens/DomainName';
import { getTagName } from 'ui/shared/EntityTags/utils';
import getChainTooltipText from 'ui/shared/externalChains/getChainTooltipText';
import type { IconName } from 'ui/shared/IconSvg';

import { distributeEntityProps, getContentProps, getIconProps } from '../base/utils';
import AddressEntityContentProxy from './AddressEntityContentProxy';
import AddressIconDelegated from './AddressIconDelegated';
import AddressIdenticon from './AddressIdenticon';

type LinkProps = EntityBase.LinkBaseProps & Pick<EntityProps, 'address'>;

const getDisplayedAddress = (address: AddressProp, altHash?: string) => {
  return address.filecoin?.robust ?? address.filecoin?.id ?? altHash ?? address.hash;
};

const Link = chakra((props: LinkProps) => {
  const defaultHref = route(
    { pathname: '/address/[hash]', query: { ...props.query, hash: props.address.hash } },
    { chain: props.chain, external: props.external },
  );

  return (
    <EntityBase.Link
      { ...props }
      href={ props.href ?? defaultHref }
    >
      { props.children }
    </EntityBase.Link>
  );
});

type IconProps = Pick<EntityProps, 'address' | 'isSafeAddress' | 'noRegistryLabel'> & EntityBase.IconBaseProps;

function getRegistryLabel(address: AddressProp, chain?: EntityProps['chain'], noRegistryLabel?: boolean) {
  return !chain && !noRegistryLabel ? getRegistryEntry(address.hash, Boolean(address.is_contract)) : undefined;
}

const Icon = (props: IconProps) => {
  const registryEntry = getRegistryLabel(props.address, props.chain, props.noRegistryLabel);
  if (props.noIcon && !registryEntry) {
    return null;
  }

  const shield = (() => {
    if ('shield' in props) {
      return props.shield;
    }

    if (props.chain) {
      return props.chain.logo ? { src: props.chain.logo } : { name: 'networks/icon-placeholder' as const };
    }
  })();
  const hintPostfix: string = props.hintPostfix ?? (props.chain && props.shield !== false ? getChainTooltipText(props.chain, ' on ') : '');

  const styles = getIconProps(props, Boolean(shield));

  if (props.isLoading) {
    return <Skeleton { ...styles } loading borderRadius="full" flexShrink={ 0 }/>;
  }

  if (registryEntry) {
    return (
      <Image
        src={ registryEntry.logo.mark }
        alt={ `${ registryEntry.entity } logo` }
        boxSize="18px"
        marginRight={ styles.marginRight }
        borderRadius={ 0 }
        flexShrink={ 0 }
      />
    );
  }

  if ('src' in props || 'name' in props) {
    return <EntityBase.Icon { ...props } shield={ shield }/>;
  }

  const isDelegatedAddress = props.address.proxy_type === 'eip7702';

  if (props.address.is_contract && !isDelegatedAddress) {
    if (props.isSafeAddress) {
      return (
        <EntityBase.Icon
          { ...props }
          shield={ shield }
          name="brands/safe"
        />
      );
    }

    const isProxy = Boolean(props.address.implementations?.length);
    const isVerified = isProxy ? props.address.is_verified && props.address.implementations?.every(({ name }) => Boolean(name)) : props.address.is_verified;
    const contractIconName: IconName = props.address.is_verified ? 'contracts/verified' : 'contracts/regular';
    const label = (isVerified ? 'verified ' : '') + (isProxy ? 'proxy contract' : 'contract') + hintPostfix;

    return (
      <EntityBase.Icon
        { ...props }
        shield={ shield }
        name={ isProxy ? 'contracts/proxy' : contractIconName }
        color={ isVerified ? 'green.500' : undefined }
        borderRadius={ 0 }
        hint={ label.slice(0, 1).toUpperCase() + label.slice(1) }
      />
    );
  }

  const label = (() => {
    if (isDelegatedAddress) {
      return (props.address.is_verified ? 'EOA + verified code' : 'EOA + code') + hintPostfix;
    }

    if (props.chain) {
      return 'Address' + hintPostfix;
    }

    return props.hint;
  })();

  return (
    <Tooltip
      content={ label }
      disabled={ !label }
      interactive={ props.tooltipInteractive }
      positioning={ shield ? { offset: { mainAxis: 8 } } : undefined }
    >
      <Flex marginRight={ styles.marginRight } position="relative">
        <AddressIdenticon
          size={ props.size ?? (props.variant === 'heading' ? 30 : 20) }
          hash={ getDisplayedAddress(props.address) }
        />
        { shield && <EntityBase.IconShield { ...shield }/> }
        { isDelegatedAddress && <AddressIconDelegated isVerified={ Boolean(props.address.is_verified) }/> }
      </Flex>
    </Tooltip>
  );
};

export type ContentProps = Omit<EntityBase.ContentBaseProps, 'text'> & Pick<EntityProps, 'address' | 'noRegistryLabel' | 'chain' | 'truncateName'> &
  { altHash?: string };

const Content = chakra((props: ContentProps) => {
  const displayedAddress = getDisplayedAddress(props.address, props.altHash);
  const nameTag = (() => {
    const tagData = props.address.metadata?.tags.find(tag => tag.tagType === 'name');
    if (!tagData || !tagData.name) {
      return;
    }

    return getTagName(tagData, props.address.hash);
  })();
  const registryEntry = getRegistryLabel(props.address, props.chain, props.noRegistryLabel);
  const preferredName = (isProductEntry(registryEntry) ? registryEntry?.name : undefined) || nameTag;
  const domain = !preferredName && legacyNamesEnabled && props.address.ens_domain_name;
  const displayedName = preferredName || domain || props.address.name || registryEntry?.name;

  const isProxy = props.address.implementations && props.address.implementations.length > 0 && props.address.proxy_type !== 'eip7702';

  if (isProxy && !isProductEntry(registryEntry)) {
    return <AddressEntityContentProxy { ...props }/>;
  }

  if (displayedName) {
    const styles = getContentProps(props.variant);

    const name = domain ? <DomainName name={ domain }/> : displayedName;
    const title = domain ? isolatedName(domain) : displayedName;
    const label = (
      <VStack gap={ 0 } py={ 1 } color="inherit">
        <Box fontWeight="semibold" whiteSpace="pre-wrap" wordBreak="break-word">{ name }</Box>
        <Box whiteSpace="pre-wrap" wordBreak="break-word">
          { displayedAddress }
        </Box>
      </VStack>
    );

    return (
      <Tooltip
        content={ label }
        contentProps={{ maxW: { base: 'calc(100vw - 8px)', lg: '400px' } }}
        triggerProps={{ minW: 0 }}
        interactive={ props.tooltipInteractive }
        disabled={ props.noTooltip }
      >
        <Skeleton
          loading={ props.isLoading }
          title={ props.truncateName ? title : undefined }
          overflow={ registryEntry && !props.truncateName ? 'visible' : 'hidden' }
          textOverflow={ registryEntry && !props.truncateName ? 'clip' : 'ellipsis' }
          whiteSpace="nowrap"
          fontWeight={ registryEntry ? 'semibold' : undefined }
          data-entity-content
          { ...styles }
        >
          { name }
        </Skeleton>
      </Tooltip>
    );
  }

  return (
    <EntityBase.Content
      { ...props }
      text={ displayedAddress }
    />
  );
});

type CopyProps = Omit<EntityBase.CopyBaseProps, 'text'> & Pick<EntityProps, 'address'> & { altHash?: string };

const Copy = (props: CopyProps) => {
  return (
    <EntityBase.Copy
      { ...props }
      text={ getDisplayedAddress(props.address, props.altHash) }
    />
  );
};

const Container = EntityBase.Container;
const registryPillStyles = {
  minW: 'max-content',
  gap: 1.5,
  px: 1.5,
  py: 0.5,
  borderWidth: '1px',
  borderColor: { _dark: 'rgba(24, 201, 148, 0.42)', _light: 'rgba(23, 135, 94, 0.38)' },
  bg: { _dark: 'rgba(24, 201, 148, 0.14)', _light: 'rgba(23, 135, 94, 0.12)' },
  borderRadius: 'pill',
} as const;

const officialRegistryPillStyles = {
  ...registryPillStyles,
  borderColor: { _dark: 'rgba(135, 168, 255, 0.42)', _light: 'rgba(43, 79, 218, 0.38)' },
  bg: 'badge.blue.bg',
  css: {
    '& > img': { marginRight: 0 },
    // the copy button keeps its touch size and gives up its empty side room, so that the name stays whole on a phone and a tablet
    '& > button': { marginLeft: { base: '-6px', lg: '-2px', xl: 1 }, marginRight: { base: '-12px', lg: '-6px', xl: 0 } },
  },
} as const;

const getRegistryPillStyles = (entry: ReturnType<typeof getRegistryEntry>) =>
  entry?.kind === 'exchange' ? registryPillStyles : officialRegistryPillStyles;

const RegistryContainer = chakra(({ address, ...props }: EntityBase.ContainerBaseProps & { address: AddressProp }) => {
  const entry = getRegistryEntry(address.hash, Boolean(address.is_contract));
  return (
    <Container
      { ...props }
      { ...(entry ? getRegistryPillStyles(entry) : {}) }
    />
  );
});

interface AddressProp extends Partial<AddressParam> {
  hash: string;
}

export interface EntityProps extends EntityBase.EntityBaseProps {
  address: AddressProp;
  isSafeAddress?: boolean;
  noHighlight?: boolean;
  noAltHash?: boolean;
  noRegistryLabel?: boolean;
  truncateName?: boolean;
}

const AddressEntity = (props: EntityProps) => {
  useIncipioPools();
  const multichainContext = useMultichainContext();
  const partsProps = distributeEntityProps(props, multichainContext);
  const highlightContext = useAddressHighlightContext(props.noHighlight);
  const settingsContext = useSettingsContext();

  const altHash = !props.noAltHash && settingsContext?.addressFormat === 'bech32' ? toBech32Address(props.address.hash) : undefined;
  const registryEntry = getRegistryLabel(props.address, props.chain, props.noRegistryLabel);

  // inside highlight context all tooltips should be interactive
  // because non-interactive ones will not pass 'onMouseLeave' event to the parent component
  // see issue - https://github.com/chakra-ui/chakra-ui/issues/9939#issuecomment-2810567024
  const content = <Content { ...partsProps.content } chain={ props.chain } altHash={ altHash } tooltipInteractive={ Boolean(highlightContext) }/>;

  return (
    <Container
      // we have to use the global classnames here, see theme/global.ts
      // otherwise, if we use sx prop, Chakra will generate the same styles for each instance of the component on the page
      className={ `${ props.className } address-entity ${ props.noCopy ? 'address-entity_no-copy' : '' }` }
      data-hash={ highlightContext && !props.isLoading ? props.address.hash : undefined }
      onMouseEnter={ highlightContext?.onMouseEnter }
      onMouseLeave={ highlightContext?.onMouseLeave }
      position="relative"
      zIndex={ 0 }
      w="fit-content"
      maxW="100%"
      { ...(registryEntry ? getRegistryPillStyles(registryEntry) : {}) }
      data-entity-kind="address"
    >
      <Icon { ...partsProps.icon } tooltipInteractive={ Boolean(highlightContext) }/>
      { props.noLink ? content : <Link { ...partsProps.link }>{ content }</Link> }
      <Copy { ...partsProps.copy } altHash={ altHash } tooltipInteractive={ Boolean(highlightContext) }/>
    </Container>
  );
};

export default React.memo(chakra(AddressEntity));

export {
  Container,
  RegistryContainer,
  Link,
  Icon,
  Content,
  Copy,
};
