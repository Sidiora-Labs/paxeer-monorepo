export function keptResolvedWallet<Connector, Provider>(
  resolved: { connector: Connector; provider: Provider } | null,
  status: string,
  connector: Connector | undefined,
): { connector: Connector; provider: Provider } | null {
  return resolved !== null &&
    status !== "disconnected" &&
    connector === resolved.connector
    ? resolved
    : null;
}

export function walletResolveStarts<Connector, Provider>(
  resolved: { connector: Connector; provider: Provider } | null,
  status: string,
  connector: Connector | undefined,
): boolean {
  return (
    status === "connected" &&
    connector !== undefined &&
    keptResolvedWallet(resolved, status, connector) === null
  );
}
