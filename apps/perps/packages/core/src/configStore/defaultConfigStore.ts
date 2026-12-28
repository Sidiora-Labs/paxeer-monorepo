import { ChainNamespace } from "@paxeer-network/types";
import { NetworkId } from "@paxeer-network/types";
import { ConfigKey, ConfigStore } from "./configStore";

type ChainNamespaceType = (typeof ChainNamespace)[keyof typeof ChainNamespace];

export type URLS = {
  apiBaseUrl: string;
  publicWsUrl: string;
  privateWsUrl: string;
  operatorUrl: string | Record<ChainNamespaceType, string>;
};

export class DefaultConfigStore implements ConfigStore {
  protected map: Map<ConfigKey, any>;

  constructor(init: Partial<Record<ConfigKey, any>> = {}) {
    const env = init.env || "prod";
    const networkId = (init.networkId || "mainnet") as NetworkId;
    const brokerId = init?.brokerId || "paxeer-network";
    const brokerName = init?.brokerName || "paxeer-network";
    const chainNamespace = init?.chainNamespace || ChainNamespace.evm;

    for (const key of [
      "apiBaseUrl",
      "publicWsUrl",
      "privateWsUrl",
      "operatorUrl",
    ] as const) {
      const raw = init[key];
      const value =
        key === "operatorUrl" && typeof raw === "object"
          ? raw?.[chainNamespace]
          : raw;
      const scheme = key.endsWith("WsUrl") ? /^wss?:\/\//i : /^https?:\/\//i;
      if (typeof value !== "string" || !scheme.test(value)) {
        throw new Error(`Missing or invalid ${key}`);
      }
      try {
        new URL(value);
      } catch {
        throw new Error(`Invalid ${key}`);
      }
    }

    this.map = new Map<ConfigKey, any>([
      ["env", env],
      ["brokerId", brokerId],
      ["brokerName", brokerName],
      ["networkId", networkId],
      ["chainNamespace", chainNamespace],
      ["apiBaseUrl", init["apiBaseUrl"]],
      ["publicWsUrl", init["publicWsUrl"]],
      ["privateWsUrl", init["privateWsUrl"]],
      ["operatorUrl", init["operatorUrl"]],
    ]);

    for (const key of [
      "layerZeroRpcUrl",
      "vaultApiUrl",
      "vaultWebsiteUrl",
    ] as const) {
      if (init[key]) this.map.set(key, init[key]);
    }
  }
  get<T>(key: ConfigKey): T {
    const value = this.map.get(key);
    if (typeof value !== "object" || value === null) {
      return value;
    }

    return value[this.get("chainNamespace") as ChainNamespace] as T;
  }
  getOr<T>(key: ConfigKey, defaultValue: T): T {
    return this.map.get(key) ?? defaultValue;
  }
  set<T>(key: ConfigKey, value: T): void {
    this.map.set(key, value);
  }
  clear(): void {
    throw new Error("Method not implemented.");
  }
}
