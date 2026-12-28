import { isHttpUrl } from "@paxeer-network/utils";
import { useConfig } from "@paxeer-network/hooks";

export function useCampaignApi() {
  const base = useConfig("apiBaseUrl");
  if (!isHttpUrl(base)) {
    throw new Error("Missing or invalid apiBaseUrl for campaigns");
  }
  return base.replace(/\/+$/, "");
}
