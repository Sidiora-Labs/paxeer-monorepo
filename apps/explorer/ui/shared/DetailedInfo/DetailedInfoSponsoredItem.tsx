import { Box } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import { useAppContext } from 'lib/contexts/app';
import * as cookies from 'lib/cookies';
import useIsMobile from 'lib/hooks/useIsMobile';
import AdBanner from 'ui/shared/ad/AdBanner';

import * as DetailedInfo from './DetailedInfo';

const feature = config.features.adsBanner;

interface Props {
  isLoading?: boolean;
}

const SponsoredBanner = ({ isLoading }: Props) => {
  const isMobile = useIsMobile();
  const slot = React.useRef<HTMLDivElement>(null);
  const [ delivered, setDelivered ] = React.useState(false);

  React.useEffect(() => {
    const root = slot.current;
    if (!root) return;

    // Provider scripts insert their own media inside fixed-size, initially empty placeholders.
    const frames = new WeakMap<HTMLIFrameElement, string>();
    const update = () => {
      const visible = Array.from(root.querySelectorAll('img, iframe')).some(media => {
        if (media.closest('[hidden], [width="0"], [height="0"]')) return false;
        for (let node: Element | null = media; node && node !== root; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.display === 'none' || style.visibility === 'hidden') return false;
        }
        if (media instanceof HTMLImageElement) return media.complete && media.naturalWidth > 1;
        return media instanceof HTMLIFrameElement && frames.get(media) === media.src;
      });
      setDelivered(visible);
    };
    const onMedia = (event: Event) => {
      const media = event.target;
      if (media instanceof HTMLIFrameElement) {
        if (event.type === 'load' && media.src && media.src !== 'about:blank') frames.set(media, media.src);
        else frames.delete(media);
      }
      update();
    };
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true, attributeFilter: [ 'src', 'hidden', 'style', 'class', 'width', 'height' ] });
    root.addEventListener('load', onMedia, true);
    root.addEventListener('error', onMedia, true);
    update();
    return () => {
      observer.disconnect();
      root.removeEventListener('load', onMedia, true);
      root.removeEventListener('error', onMedia, true);
    };
  }, []);

  const show = delivered && !isLoading;
  return (
    <>
      { show && <DetailedInfo.ItemLabel hint="Sponsored banner advertisement">Sponsored</DetailedInfo.ItemLabel> }
      <DetailedInfo.ItemValue display={ show ? 'flex' : 'none' } mt={{ base: 0, lg: 1 }}>
        <Box ref={ slot } w="100%">
          <AdBanner format={ isMobile ? 'mobile' : 'desktop' } isLoading={ isLoading }/>
        </Box>
      </DetailedInfo.ItemValue>
    </>
  );
};

const DetailedInfoSponsoredItem = ({ isLoading }: Props) => {
  const { adBannerProvider, cookies: serverCookies } = useAppContext();
  if (!feature.isEnabled || !adBannerProvider || adBannerProvider === 'none' || cookies.get(cookies.NAMES.ADBLOCK_DETECTED, serverCookies) === 'true') {
    return null;
  }

  return <SponsoredBanner key={ adBannerProvider } isLoading={ isLoading }/>;
};

export default React.memo(DetailedInfoSponsoredItem);
