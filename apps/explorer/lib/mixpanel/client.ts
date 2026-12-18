import config from 'configs/app';

const client = config.features.mixpanel.isEnabled && typeof window !== 'undefined' ?
  (await import('mixpanel-browser')).default : undefined;

export default client;
