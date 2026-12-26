import Base64 from 'crypto-js/enc-base64';
import sha256 from 'crypto-js/sha256';

import { AD_FRAME_ATTRIBUTES } from 'ui/shared/ad/consts';

const sources = {
  coinzilla: {
    script: 'https://coinzillatag.com',
    connect: 'https://coinzilla.com https://*.coinzilla.com https://request-global.czilladx.com',
    image: 'https://cdn.coinzilla.io',
    frame: 'https://request-global.czilladx.com',
    font: 'https://request-global.czilladx.com',
  },
  text: {
    script: 'https://cdn.adx.ws',
    connect: 'https://*.adx.ws',
    image: 'https://*.adx.ws',
  },
  slise: {
    script: 'https://v1.slise.xyz',
    connect: 'https://*.slise.xyz',
    image: 'https://*.slise.xyz',
    frame: 'https://*.slise.xyz',
  },
  adbutler: {
    script: 'https://servedbyadbutler.com',
    connect: 'https://servedbyadbutler.com',
    image: 'https://servedbyadbutler.com',
    frame: 'https://servedbyadbutler.com',
  },
};

export type AdSlot = keyof typeof sources;

const common = [
  'default-src \'none\'',
  'base-uri \'none\'',
  'form-action \'none\'',
  'frame-ancestors \'self\'',
  'style-src \'unsafe-inline\'',
  `sandbox ${ AD_FRAME_ATTRIBUTES.sandbox }`,
];

export const marketplaceBannerPolicy = [ ...common, 'img-src \'self\' data:' ].join(';');

export function adFramePolicy(slot: AdSlot, bootstrap: string) {
  const source = sources[slot];
  return [
    ...common,
    `script-src 'sha256-${ Base64.stringify(sha256(bootstrap)) }' ${ source.script }`,
    `connect-src ${ source.connect }`,
    `img-src data: ${ source.image }`,
    'frame' in source && `frame-src ${ source.frame }`,
    'font' in source && `font-src ${ source.font }`,
  ].filter(Boolean).join(';');
}
