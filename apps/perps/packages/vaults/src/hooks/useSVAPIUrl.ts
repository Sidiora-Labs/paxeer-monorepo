import { useVaultUrl } from "../api/env";

export function useSVApiUrl() {
  return useVaultUrl("vaultApiUrl")!;
}
