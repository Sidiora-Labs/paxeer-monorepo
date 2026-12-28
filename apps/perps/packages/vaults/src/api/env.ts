import { isHttpUrl } from "@paxeer-network/utils";
import { useConfig } from "@paxeer-network/hooks";

export function useVaultUrl(key: "vaultApiUrl" | "vaultWebsiteUrl") {
  const value = useConfig(key);
  if (isHttpUrl(value)) {
    return value.replace(/\/+$/, "");
  }
  if (key === "vaultApiUrl") throw new Error(`Missing or invalid ${key}`);
  return undefined;
}
