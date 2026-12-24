export function browserWalletLabel(name?: string, provider?: unknown): string {
  const walletInfo = provider as
    | { info?: { name?: unknown }; name?: unknown }
    | null
    | undefined;
  const announcedName = walletInfo?.info?.name ?? walletInfo?.name;
  if (typeof announcedName === "string" && announcedName.trim()) {
    return announcedName.trim();
  }

  const connectorName = name?.trim();
  return connectorName && connectorName.toLowerCase() !== "injected"
    ? connectorName
    : "Browser wallet";
}
