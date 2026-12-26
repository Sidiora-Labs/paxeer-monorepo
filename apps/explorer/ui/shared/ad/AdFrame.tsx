import React from 'react';

import config from 'configs/app';
import { useColorModeValue } from 'toolkit/chakra/color-mode';

import { AD_FRAME_ATTRIBUTES, TEXT_MAX_HEIGHT } from './consts';

interface Props {
  className?: string;
  slot: string;
  width?: number;
  height?: number;
  onDelivery?: (delivered: boolean) => void;
}

const AdFrame = ({ className, slot, width, height, onDelivery }: Props) => {
  const ref = React.useRef<HTMLIFrameElement>(null);
  const [ deliveredHeight, setDeliveredHeight ] = React.useState<number | null>();
  const colorScheme = useColorModeValue('light', 'dark');

  React.useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (!event.source || event.source !== ref.current?.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      const keys = Object.keys(data);
      if (keys.length === 1 && keys[0] === 'status' && data.status === 'empty') {
        setDeliveredHeight(null);
        onDelivery?.(false);
      } else if (
        keys.length === 2 && keys.includes('status') && keys.includes('height') &&
        data.status === 'loaded' && Number.isInteger(data.height) &&
        data.height > 0 && data.height <= (height ?? TEXT_MAX_HEIGHT)
      ) {
        setDeliveredHeight(height ?? data.height);
        onDelivery?.(true);
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [ height, onDelivery ]);

  if (deliveredHeight === null) return null;

  // Keep lazy frames measurable without allocating space until a creative arrives.
  return (
    <iframe
      { ...AD_FRAME_ATTRIBUTES }
      ref={ ref }
      src={ `${ config.app.basePath }/ad-frame/${ slot }` }
      title={ width ? 'Banner advertisement' : 'Sponsored text' }
      className={ deliveredHeight ? className : undefined }
      width={ width ?? '100%' }
      height={ deliveredHeight ?? height ?? 48 }
      style={{
        display: 'block',
        maxWidth: '100%',
        border: 0,
        colorScheme,
        ...(!deliveredHeight && { position: 'absolute', visibility: 'hidden' }),
      }}
    />
  );
};

export default AdFrame;
