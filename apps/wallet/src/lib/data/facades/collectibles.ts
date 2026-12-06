import { BlockscoutClient } from '../client';
import { selectedWalletChainId, type WalletReadOptions } from '@/lib/wallet-read-contract';
import { mediaSource } from '@/lib/security/media-policy';

export interface WalletCollectible {
  id: string;
  tokenId: string;
  collectionAddress: string;
  name: string;
  collection: string;
  image: string | null;
}

export type CollectiblesCursor = Record<string, string>;

export interface WalletCollectiblesPage {
  items: WalletCollectible[];
  next_page_params: CollectiblesCursor | null;
}

const client = new BlockscoutClient({ baseUrl: '/wallet/api/wallet' });
const addressPattern = /^0x[0-9a-fA-F]{40}$/;
const cursorPatterns: Record<string, RegExp> = {
  items_count: /^\d{1,10}$/,
  token_contract_address_hash: addressPattern,
  token_id: /^\d{1,78}$/,
  token_type: /^ERC-(721|1155|404)$/,
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cursor(value: unknown): CollectiblesCursor | null {
  if (value === null) return null;
  if (!record(value) || Object.keys(value).length === 0) {
    throw new Error('Collectibles pagination is invalid');
  }
  const result: CollectiblesCursor = {};
  for (const [key, entry] of Object.entries(value)) {
    if (
      !Object.hasOwn(cursorPatterns, key) ||
      !(typeof entry === 'string' || (typeof entry === 'number' && Number.isSafeInteger(entry))) ||
      !cursorPatterns[key].test(String(entry))
    ) {
      throw new Error('Collectibles pagination is invalid');
    }
    result[key] = String(entry);
  }
  return result;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 256) : null;
}

function collectible(value: unknown): WalletCollectible {
  if (
    !record(value) ||
    typeof value.id !== 'string' ||
    !/^\d{1,78}$/.test(value.id) ||
    !record(value.token) ||
    typeof value.token.address_hash !== 'string' ||
    !addressPattern.test(value.token.address_hash)
  ) {
    throw new Error('Collectibles response is invalid');
  }
  const metadata = record(value.metadata) ? value.metadata : {};
  const thumbnails = record(value.thumbnails) ? value.thumbnails : {};
  let image: string | null = null;
  for (const source of [thumbnails['250x250'], value.image_url, metadata.image]) {
    // NFT metadata cannot select a local route or bypass the image proxy.
    if (typeof source !== 'string' || !source.startsWith('https://')) continue;
    const safe = mediaSource(source);
    if (safe) {
      image = safe;
      break;
    }
  }
  const collectionAddress = value.token.address_hash.toLowerCase();
  return {
    id: `${collectionAddress}:${value.id}`,
    tokenId: value.id,
    collectionAddress,
    name: text(metadata.name) ?? `#${value.id}`,
    collection: text(value.token.name) ?? collectionAddress,
    image,
  };
}

export async function getWalletCollectibles(
  address: string,
  page: CollectiblesCursor | null = null,
  options: WalletReadOptions = {}
): Promise<WalletCollectiblesPage> {
  const chainId = options.chainId ?? selectedWalletChainId();
  if (chainId !== 125) throw new Error('Collectibles are unavailable on this network');
  if (!addressPattern.test(address)) throw new TypeError('Collectibles address is invalid');
  const params = cursor(page);
  const response = await client.get<unknown>(
    `/v2/addresses/${address.toLowerCase()}/nft`,
    params ?? undefined,
    { ...options, chainId }
  );
  if (!record(response) || !Array.isArray(response.items)) {
    throw new Error('Collectibles response is invalid');
  }
  const next = cursor(response.next_page_params);
  if (
    next &&
    params &&
    JSON.stringify(Object.entries(next).sort()) === JSON.stringify(Object.entries(params).sort())
  ) {
    throw new Error('Collectibles pagination did not advance');
  }
  return { items: response.items.map(collectible), next_page_params: next };
}
