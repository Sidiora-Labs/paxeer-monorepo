import type { GridProps, HTMLChakraProps } from '@chakra-ui/react';
import { Box, Grid, Flex, Text, VStack } from '@chakra-ui/react';
import { useQuery } from '@tanstack/react-query';
import React from 'react';

import type { CustomLinksGroup } from 'types/footerLinks';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import type { ResourceError } from 'lib/api/resources';
import useApiQuery from 'lib/api/useApiQuery';
import useFetch from 'lib/hooks/useFetch';
import { Button } from 'toolkit/chakra/button';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { copy } from 'toolkit/utils/htmlEntities';
import type { IconName } from 'ui/shared/IconSvg';
import IconSvg from 'ui/shared/IconSvg';
import { frameColumn } from 'ui/shared/layout/utils';
import NetworkAddToWallet from 'ui/shared/NetworkAddToWallet';
import NetworkLogo from 'ui/snippets/networkLogo/NetworkLogo';

import FooterLinkItem from './FooterLinkItem';
import IntTxsIndexingStatus from './IntTxsIndexingStatus';

const MAX_LINKS_COLUMNS = 3;

const SOCIAL_ICONS: Array<{ hosts: Array<string>; icon: IconName }> = [
  { hosts: [ 'x.com', 'twitter.com' ], icon: 'social/twitter' },
  { hosts: [ 'github.com' ], icon: 'social/git' },
  { hosts: [ 'discord.gg', 'discord.com' ], icon: 'social/discord' },
  { hosts: [ 't.me', 'telegram.me' ], icon: 'social/telega' },
];

const getSocialIcon = (url: string): IconName | undefined => {
  const host = url.match(/^https?:\/\/([^/?#]+)/i)?.[1]?.toLowerCase().replace(/^www\./, '');

  if (!host) {
    return undefined;
  }

  return SOCIAL_ICONS.find((item) => item.hosts.includes(host))?.icon;
};

function shortVersion(version: string) {
  return version.replace(/\b[0-9a-f]{8,64}\b/gi, (hash) => hash.slice(0, 7));
}

const Footer = () => {

  const { data: backendVersionData } = useApiQuery('general:config_backend_version', {
    queryOptions: {
      staleTime: Infinity,
      enabled: !config.features.multichain.isEnabled,
      refetchOnMount: false,
    },
  });

  const fetch = useFetch();

  const { isPlaceholderData, data: linksData } = useQuery<unknown, ResourceError<unknown>, Array<CustomLinksGroup>>({
    queryKey: [ 'footer-links' ],
    queryFn: async() => fetch(config.UI.footer.links || '', undefined, { resource: 'footer-links' }),
    enabled: Boolean(config.UI.footer.links),
    staleTime: Infinity,
    placeholderData: [],
  });

  const isLinksLoading = Boolean(config.UI.footer.links) && isPlaceholderData;

  const fixedLinkGroups: Array<CustomLinksGroup> = React.useMemo(() => {
    return [
      {
        title: 'Explore',
        links: [
          { text: 'Blocks', url: route({ pathname: '/blocks' }) },
          { text: 'Transactions', url: route({ pathname: '/txs' }) },
          { text: 'Tokens', url: route({ pathname: '/tokens' }) },
          !config.UI.views.address.hiddenViews?.top_accounts && { text: 'Top accounts', url: route({ pathname: '/accounts' }) },
        ].filter(Boolean),
      },
      {
        title: 'Network',
        links: [
          config.features.stats.isEnabled && { text: 'Chain stats', url: route({ pathname: '/stats' }) },
          config.features.gasTracker.isEnabled && { text: 'Gas tracker', url: route({ pathname: '/gas-tracker' }) },
          config.features.validators.isEnabled && { text: 'Validators', url: route({ pathname: '/validators' }) },
          { text: 'Verified contracts', url: route({ pathname: '/verified-contracts' }) },
        ].filter(Boolean),
      },
      {
        title: 'Developers',
        links: [
          config.features.apiDocs.isEnabled && { text: 'API docs', url: route({ pathname: '/api-docs' }) },
          { text: 'Verify contract', url: route({ pathname: '/contract-verification' }) },
          config.features.advancedFilter.isEnabled && { text: 'Advanced filter', url: route({ pathname: '/advanced-filter' }) },
        ].filter(Boolean),
      },
    ];
  }, []);

  const linkColumns = React.useMemo(() => {
    const configGroups = (linksData || []).map((group) => ({ group, isExternal: true }));
    const fixedGroups = fixedLinkGroups.map((group) => ({ group, isExternal: false }));

    const columns = Array.from({ length: MAX_LINKS_COLUMNS }, () => [] as Array<{ group: CustomLinksGroup; isExternal: boolean }>);
    [ ...fixedGroups, ...configGroups ].forEach((group, index) => columns[index % MAX_LINKS_COLUMNS].push(group));

    return columns;
  }, [ linksData, fixedLinkGroups ]);

  const handleBackToTop = React.useCallback(() => {
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, []);

  const containerProps: HTMLChakraProps<'div'> = {
    as: 'footer',
    overflowWrap: 'anywhere',
    borderTopWidth: 'var(--chakra-border-widths-1)',
    borderTopColor: 'border.divider',
    bgColor: 'surface',
  };

  const contentProps: HTMLChakraProps<'div'> = {
    ...frameColumn,
    pt: 8,
    pb: 5,
  };

  const columnsProps: GridProps = {
    gridTemplateColumns: { base: 'repeat(2, minmax(0, 1fr))', lg: '36% repeat(3, minmax(0, 1fr))' },
    columnGap: 6,
    rowGap: 4,
    borderTopWidth: '1px',
    borderColor: 'hairline',
    pt: 6,
  };

  const renderRecaptcha = () => {
    if (!config.services.reCaptchaV2.siteKey) {
      return null;
    }

    return (
      <Box textStyle="xs" color="text.secondary">
        <span>This site is protected by reCAPTCHA and the Google </span>
        <Link href="https://policies.google.com/privacy" external noIcon>Privacy Policy</Link>
        <span> and </span>
        <Link href="https://policies.google.com/terms" external noIcon>Terms of Service</Link>
        <span> apply.</span>
      </Box>
    );
  };

  return (
    <Box { ...containerProps }>
      <Box { ...contentProps }>
        <Flex
          data-label="footer-top"
          alignItems="center"
          justifyContent="space-between"
          columnGap={ 4 }
          rowGap={ 3 }
          flexWrap="wrap"
          mb={ 4 }
        >
          <Flex
            data-label="footer-social"
            alignItems="center"
            columnGap={ 4 }
            rowGap={ 2 }
            flexWrap="wrap"
            _empty={{ display: 'none' }}
          >
            { config.UI.navigation.otherLinks.map((link) => (
              <FooterLinkItem key={ link.text } text={ link.text } url={ link.url } icon={ getSocialIcon(link.url) || 'globe' }/>
            )) }
          </Flex>
          <Button ml="auto" data-label="back-to-top" variant="link" size="sm" onClick={ handleBackToTop } textStyle="xs">
            Back to Top
            <IconSvg aria-hidden={ true } name="arrows/east-mini" boxSize={ 5 } transform="rotate(90deg)"/>
          </Button>
        </Flex>

        <Grid { ...columnsProps } data-label="footer-columns">
          <VStack data-label="footer-brand" align="start" gap={ 3 } gridColumn={{ base: '1 / -1', lg: 'auto' }}>
            <NetworkLogo/>
            <Text fontSize="15px" fontWeight="semibold">Powered by { config.chain.name }</Text>
            <Text maxW="360px" fontSize="13.5px" color="text.secondary">
              The block explorer for { config.chain.name } lets you search blocks, transactions, addresses, tokens and kernel activity.
            </Text>
            { !config.features.multichain.isEnabled && <NetworkAddToWallet source="Footer"/> }
            { !config.UI.indexingAlert.intTxs.isHidden && <IntTxsIndexingStatus/> }
          </VStack>
          { linkColumns.map((groups, index) => (
            <Box
              key={ index }
              data-label="footer-column"
              display={{ base: 'contents', lg: 'block' }}
            >
              { groups.map(({ group, isExternal }) => (
                <Box key={ group.title } _notFirst={{ mt: { lg: 4 } }}>
                  <Skeleton as="h2" fontSize="15px" fontWeight="semibold" mb={ 2 } loading={ isLinksLoading }>{ group.title }</Skeleton>
                  <VStack gap={ 0 } alignItems="start">
                    { group.links.map((link) => isExternal ? (
                      <FooterLinkItem { ...link } key={ link.text } isLoading={ isLinksLoading }/>
                    ) : (
                      <Link
                        key={ link.text }
                        href={ link.url }
                        display="flex"
                        alignItems="center"
                        minH="30px"
                        variant="subtle"
                        fontSize="13.5px"
                      >
                        { link.text }
                      </Link>
                    )) }
                  </VStack>
                </Box>
              )) }
            </Box>
          )) }
        </Grid>

        <Flex
          data-label="footer-bottom"
          direction={{ base: 'column', lg: 'row' }}
          mt={ 4 }
          pt={ 4 }
          borderTopWidth="var(--chakra-border-widths-1)"
          borderTopColor="border.divider"
          alignItems="center"
          justifyContent="space-between"
          columnGap={ 4 }
          rowGap={ 2 }
          flexWrap="wrap"
        >
          <Text fontSize="12.5px" color="text.secondary">Paxscan { copy } { (new Date()).getFullYear() }</Text>
          { renderRecaptcha() }
          <Flex maxW="100%" justify="center" gap={ 3 } fontSize="12.5px" color="text.secondary" flexWrap="wrap" _empty={{ display: 'none' }}>
            { backendVersionData?.backend_version && (
              <Text title={ backendVersionData.backend_version }>Backend { shortVersion(backendVersionData.backend_version) }</Text>
            ) }
            { config.UI.footer.frontendVersion && (
              <Text title={ config.UI.footer.frontendVersion }>Frontend { shortVersion(config.UI.footer.frontendVersion) }</Text>
            ) }
          </Flex>
        </Flex>
      </Box>
    </Box>
  );
};

export default React.memo(Footer);
