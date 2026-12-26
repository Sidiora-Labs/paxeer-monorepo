import { chakra } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';

import AdFrame from './AdFrame';

const TextAd = ({ className }: { className?: string }) => {
  if (!config.features.adsText.isEnabled) return null;
  return <AdFrame slot="text" className={ className }/>;
};

export default chakra(TextAd);
