import { chakra } from '@chakra-ui/react';
import React from 'react';

import type { BannerFormat } from './types';
import { SUPPORTED_AD_BANNER_PROVIDERS } from 'types/client/adProviders';

import config from 'configs/app';
import { useAppContext } from 'lib/contexts/app';
import useIsMobile from 'lib/hooks/useIsMobile';

import AdFrame from './AdFrame';
import { DESKTOP_BANNER_HEIGHT, DESKTOP_BANNER_WIDTH, MOBILE_BANNER_HEIGHT, MOBILE_BANNER_WIDTH } from './consts';

interface Props {
  className?: string;
  isLoading?: boolean;
  format?: BannerFormat;
  onDelivery?: (delivered: boolean) => void;
}

const AdBanner = ({ className, isLoading, format = 'responsive', onDelivery }: Props) => {
  const provider = useAppContext().adBannerProvider;
  const isMobile = useIsMobile();
  if (!config.features.adsBanner.isEnabled || isLoading) return null;
  if (!provider || provider === 'none' || !SUPPORTED_AD_BANNER_PROVIDERS.includes(provider)) return null;

  const mobile = format === 'mobile' || (format === 'responsive' && isMobile);
  const slot = `${ provider }-${ mobile ? 'mobile' : 'desktop' }`;

  return (
    <AdFrame
      key={ slot }
      slot={ slot }
      width={ mobile ? MOBILE_BANNER_WIDTH : DESKTOP_BANNER_WIDTH }
      height={ mobile ? MOBILE_BANNER_HEIGHT : DESKTOP_BANNER_HEIGHT }
      className={ className }
      onDelivery={ onDelivery }
    />
  );
};

export default chakra(AdBanner);
