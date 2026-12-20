import './storage';
import { configureSwapPorts } from '@sidioralabs/paxeer-wallet-core/swap/ports';
import { cacheGet, cacheSet } from '@/lib/metaCache';
import { rewriteLogoUrl } from '@/lib/mediaProxy';

configureSwapPorts({ metadataCache: { get: cacheGet, set: cacheSet }, rewriteLogoUrl });

export * from '@sidioralabs/paxeer-wallet-core/swap/hlpmm-v2';
