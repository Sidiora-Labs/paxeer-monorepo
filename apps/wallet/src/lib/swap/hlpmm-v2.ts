import './storage';
import { configureSwapPorts } from '@paxeer/wallet-core/swap/ports';
import { cacheGet, cacheSet } from '@/lib/metaCache';
import { rewriteLogoUrl } from '@/lib/mediaProxy';

configureSwapPorts({ metadataCache: { get: cacheGet, set: cacheSet }, rewriteLogoUrl });

export * from '@paxeer/wallet-core/swap/hlpmm-v2';
