export interface ConnectConfig {
  port: number;
  databaseUrl?: string;
  internalToken?: string;
  tokenPrivateKey?: string;
  tokenKeyId: string;
  walletConnectProjectId?: string;
  walletConnectRelayUrl?: string;
  riskBlocklistUrl?: string;
  riskRpcUrl?: string;
  allowedOrigins: string[];
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): ConnectConfig {
  const port = Number(env.PORT ?? 3101);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid service port.');
  return {
    port,
    databaseUrl: env.CONNECT_DATABASE_URL,
    internalToken: env.CONNECT_INTERNAL_TOKEN,
    tokenPrivateKey: env.CONNECT_TOKEN_PRIVATE_KEY,
    tokenKeyId: env.CONNECT_TOKEN_KEY_ID ?? 'connect-1',
    walletConnectProjectId: env.WALLETCONNECT_PROJECT_ID,
    walletConnectRelayUrl: env.CONNECT_WALLETCONNECT_RELAY_URL,
    riskBlocklistUrl: env.CONNECT_RISK_BLOCKLIST_URL,
    riskRpcUrl: env.CONNECT_RISK_RPC_URL,
    allowedOrigins: (env.CONNECT_ALLOWED_ORIGINS ?? 'https://paxportwallet.com,https://evoswap.app').split(',').filter(Boolean),
  };
}
