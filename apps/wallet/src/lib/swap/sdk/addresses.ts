import { configureSwapPorts } from '@paxeer/wallet-core/swap/ports';

configureSwapPorts({ chain: { rpcUrl: process.env.NEXT_PUBLIC_PAXEER_RPC_URL ?? '' } });

export * from '@paxeer/wallet-core/swap/sdk/addresses';
