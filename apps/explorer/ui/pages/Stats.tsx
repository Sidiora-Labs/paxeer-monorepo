import { Box, chakra, Flex, Grid } from '@chakra-ui/react';
import { useIsFetching } from '@tanstack/react-query';
import React from 'react';

import useApiQuery from 'lib/api/useApiQuery';
import useEtherscanRedirects from 'lib/router/useEtherscanRedirects';
import IconSvg from 'ui/shared/IconSvg';
import { ExpandCard, TitleRow } from 'ui/shared/scan';

import ChartsWidgetsList from '../stats/ChartsWidgetsList';
import { getStatsSectionAnchorId, getStatsSectionKeys, STATS_OVERVIEW_SECTION } from '../stats/constants';
import NetworkStatsHero from '../stats/NetworkStatsHero';
import NumberWidgetsList from '../stats/NumberWidgetsList';
import RecentBlocks from '../stats/RecentBlocks';
import StatsFilters from '../stats/StatsFilters';
import useStats from '../stats/useStats';
import useStatsService, { isPaxscanStats } from '../stats/useStatsService';

function ServiceNotice({ failed }: { failed: boolean }) {
  const pending = useIsFetching({ predicate: query => String(query.queryKey[0]).startsWith('stats:') }) > 0;
  const [ slow, setSlow ] = React.useState(false);
  React.useEffect(() => {
    if (!pending) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), 1000);
    return () => window.clearTimeout(timer);
  }, [ pending ]);

  if (!failed && !slow) return null;
  return (
    <Box role="status" color="text.muted" fontSize="sm" mt={ 3 }>
      { failed ? 'Some statistics are temporarily unavailable.' : 'Loading additional statistics…' }
    </Box>
  );
}

const Stats = () => {
  const hasStatsService = useStatsService();
  const counters = useApiQuery('stats:counters', { queryOptions: { enabled: isPaxscanStats, throwOnError: false } });
  const {
    serviceError,
    onLineError,
    isPlaceholderData,
    isError,
    sections,
    currentSection,
    handleSectionChange,
    interval,
    handleIntervalChange,
    handleFilterChange,
    displayedCharts,
    initialFilterQuery,
  } = useStats();

  useEtherscanRedirects();

  const navItems = React.useMemo(() => getStatsSectionKeys(isPlaceholderData ? undefined : displayedCharts), [ displayedCharts, isPlaceholderData ]);
  const [ sectionInView, setSectionInView ] = React.useState(STATS_OVERVIEW_SECTION.id);

  // The navigation follows the page: the topmost section crossing the reading band is the one it
  // marks, so a section scrolled to from the navigation stays marked once it settles.
  React.useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }

    const anchors = navItems
      .map(({ id }) => window.document.getElementById(getStatsSectionAnchorId(id)))
      .filter((element): element is HTMLElement => element !== null);

    if (anchors.length === 0) {
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];

      if (visible) {
        setSectionInView(visible.target.id);
      }
    }, { rootMargin: '0px 0px -55% 0px' });

    anchors.forEach((anchor) => observer.observe(anchor));

    return () => observer.disconnect();
  }, [ navItems ]);

  const handleNavItemClick = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    const sectionId = event.currentTarget.getAttribute('data-section-id');

    if (!sectionId) {
      return;
    }

    setSectionInView(sectionId);
    const section = window.document.getElementById(getStatsSectionAnchorId(sectionId));
    if (section) {
      section.tabIndex = -1;
      section.focus({ preventScroll: true });
      section.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        block: 'start',
      });
    }
  }, []);

  return (
    <Box data-stats-source={ hasStatsService ? 'stats' : 'explorer' }>
      <TitleRow kind="Charts &amp; stats" icon={ <IconSvg name="navigation/chain_stats" boxSize={ 6 }/> }/>
      <Box data-stats-section={ STATS_OVERVIEW_SECTION.id } my={ 5 }
        css={{
          '& [data-scan-stat] > dt': { height: 'auto' },
          '& [data-scan-stat] [data-label]': { lineClamp: 'unset' },
          '& [data-scan-stat] [data-value][data-loading]': { width: '75%', height: '24px' },
        }}
      >
        <chakra.h2 id={ getStatsSectionAnchorId(STATS_OVERVIEW_SECTION.id) } scrollMarginTop={ 24 } mb={ 3 }
          fontSize="15.5px" fontWeight="semibold">
          <chakra.span data-section-title>{ STATS_OVERVIEW_SECTION.title }</chakra.span>
        </chakra.h2>
        <Grid
          templateColumns={{ base: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }}
          autoRows="1fr"
          gap={{ base: 2, lg: 3 }}
          css={{
            '& > [data-network-stats-hero], & > [data-stats-number-widgets]': { display: 'contents' },
            '& > [role=alert]': { gridColumn: '1 / -1' },
          }}
        >
          <NetworkStatsHero/>
          <NumberWidgetsList counters={ counters.data?.counters }/>
        </Grid>
        { isPaxscanStats && <ServiceNotice failed={ counters.isError || serviceError }/> }
      </Box>

      <StatsFilters
        isLoading={ isPlaceholderData }
        initialFilterValue={ initialFilterQuery }
        sections={ sections }
        currentSection={ currentSection }
        onSectionChange={ handleSectionChange }
        interval={ interval }
        onIntervalChange={ handleIntervalChange }
        onFilterInputChange={ handleFilterChange }
      />

      <chakra.nav data-stats-section-nav aria-label="Statistics sections" overflowX="auto" my={ 4 }>
        <Flex as="ul" listStyleType="none" gap={ 2 }>
          { navItems.map((item) => (
            <chakra.li key={ item.id } flexShrink={ 0 }>
              <chakra.button
                type="button"
                data-compact
                data-section-id={ item.id }
                data-section-active={ item.id === sectionInView || undefined }
                aria-current={ item.id === sectionInView ? 'location' : undefined }
                onClick={ handleNavItemClick }
                h="30px"
                px="10px"
                borderRadius="8px"
                fontSize="12.5px"
                fontWeight="semibold"
                bg={ item.id === sectionInView ? 'accentFill' : 'raised' }
                color={ item.id === sectionInView ? 'white' : 'text.primary' }
                _hover={{ textDecoration: 'underline' }}
              >
                { item.title }
              </chakra.button>
            </chakra.li>
          )) }
        </Flex>
      </chakra.nav>

      <ChartsWidgetsList
        onLineError={ isPaxscanStats ? onLineError : undefined }
        initialFilterQuery={ initialFilterQuery }
        isError={ isError }
        isPlaceholderData={ isPlaceholderData }
        charts={ displayedCharts }
        interval={ interval }
        sections={ sections }
        selectedSectionId={ currentSection }
      />

      <Box mt={ 6 }>
        <ExpandCard defaultOpen>
          <RecentBlocks/>
        </ExpandCard>
      </Box>
    </Box>
  );
};

export default Stats;
