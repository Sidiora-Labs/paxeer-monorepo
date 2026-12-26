import React from 'react';

import config from 'configs/app';
import { useAppContext } from 'lib/contexts/app';
import useIsMobile from 'lib/hooks/useIsMobile';
import AdBanner from 'ui/shared/ad/AdBanner';

import * as DetailedInfo from './DetailedInfo';

const SponsoredBanner = () => {
  const [ delivered, setDelivered ] = React.useState(false);

  return (
    <>
      { delivered && <DetailedInfo.ItemLabel hint="Sponsored banner advertisement">Sponsored</DetailedInfo.ItemLabel> }
      <DetailedInfo.ItemValue display={ delivered ? 'flex' : 'contents' } mt={{ base: 0, lg: 1 }}>
        <AdBanner onDelivery={ setDelivered }/>
      </DetailedInfo.ItemValue>
    </>
  );
};

const DetailedInfoSponsoredItem = ({ isLoading }: { isLoading?: boolean }) => {
  const { adBannerProvider } = useAppContext();
  const isMobile = useIsMobile();
  if (isLoading || !config.features.adsBanner.isEnabled || !adBannerProvider || adBannerProvider === 'none') return null;

  return <SponsoredBanner key={ `${ adBannerProvider }-${ isMobile }` }/>;
};

export default React.memo(DetailedInfoSponsoredItem);
