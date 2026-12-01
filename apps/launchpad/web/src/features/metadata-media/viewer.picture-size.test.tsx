import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { MetadataV2Data, MetadataMediaImage } from '@/core/clients/metadata';
import { MetadataView } from './viewer';

function detailsPictureIsBoundedToTheAvatarSize() {
  const image: MetadataMediaImage = {
    assetId: 'coin-picture', sha256: '0x' + 'a'.repeat(64), mime: 'image/png', width: 512, height: 512,
    variants: { '256': '/icon-192.png', '512': '/icon-512.png', '1024': '/icon-512-maskable.png' },
  };
  const data: MetadataV2Data = {
    token: {
      address: '0x' + '1'.repeat(40), name: 'Coin', symbol: 'COIN', decimals: 6, decimalsQuality: 'verified',
      totalSupplyRaw: '1000000', supplyQuality: 'verified', metadataRevision: '8', logoAssetId: image.assetId,
      sourcePosition: { chainId: '125', height: '1', blockHash: '0x' + 'a'.repeat(64), transactionHash: '0x' + 'b'.repeat(64), transactionIndex: '0', logIndex: '0' },
    },
    displayName: null, displaySymbol: null, description: '', tags: [], socialLinks: [], revision: '8',
  };
  const tree = JSDOM.fragment(renderToStaticMarkup(<MetadataView tokenAddress={data.token.address} tradePanel={<button>Trade</button>} data={data} pending={false} error={false} image={image} />));
  const picture = tree.querySelector('img[alt="Coin image"]')!;
  expect([...picture.classList]).toEqual(expect.arrayContaining(['size-avatar-profile', 'rounded-coin', 'object-cover']));
  expect(picture.hasAttribute('style')).toBe(false);
  expect(picture.getAttribute('src')).toBe(image.variants['512']);
}

test(detailsPictureIsBoundedToTheAvatarSize.name, detailsPictureIsBoundedToTheAvatarSize);
