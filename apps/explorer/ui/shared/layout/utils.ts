import config from 'configs/app';

export const CONTENT_MAX_WIDTH = config.UI.maxContentWidth ? 1_360 : 10_000;

export const frameColumn = {
  w: 'calc(100% - 32px)',
  maxW: `${ CONTENT_MAX_WIDTH }px`,
  mx: 'auto',
  css: {
    '@media (min-width: 768px)': { width: 'calc(100% - 48px)' },
    '@media (min-width: 1200px)': { width: 'calc(100% - 80px)' },
  },
};
