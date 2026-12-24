export function walletLabel(
  connectorName: string | undefined,
  provider?: unknown,
): string {
  const walletInfo = provider as
    | { info?: { name?: unknown }; name?: unknown }
    | null
    | undefined;
  const announcedName = walletInfo?.info?.name ?? walletInfo?.name;
  if (typeof announcedName === "string" && announcedName.trim()) {
    return announcedName.trim();
  }

  const name = connectorName?.trim();
  if (name && name.toLowerCase() !== "injected") return name;
  return "Browser wallet";
}
