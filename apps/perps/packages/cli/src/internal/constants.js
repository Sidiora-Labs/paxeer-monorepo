/** Published CLI binary name (see package.json bin field). */
const CLI_BIN_NAME = "paxeer-network-devkit";

// Known interceptor targets from the plugin system
const INTERCEPTOR_TARGETS = [
  "Trading.Layout.Desktop",
  "Trading.Layout.Mobile",
  "Trading.OrderEntry.TypeTabs",
  "Trading.OrderEntry.BuySellSwitch",
  "Trading.OrderEntry.Available",
  "Trading.OrderEntry.QuantitySlider",
  "Trading.OrderEntry.SubmitSection",
  "OrderBook.Desktop.Asks",
  "OrderBook.Desktop.Bids",
  "Deposit.DepositForm",
  "Deposit.WithdrawForm",
  "Account.AccountMenu",
  "Layout.MainMenus",
  "Table.EmptyDataIdentifier",
];

// Module types supported
const MODULE_TYPES = ["page", "component", "hook", "utils", "module"];

/**
 * Reduce PAXEER_NETWORK_API_URL to the origin the CLI appends API paths to. Before
 * the marketplace migration this variable held a full API base, so an
 * existing `/api`, `/api/marketplace`, or `/api/auth` suffix is stripped
 * instead of being duplicated.
 * @param {string | undefined} value
 * @returns {string | null}
 */
function toApiOrigin(value) {
  const trimmed = String(value || "")
    .trim()
    .replace(/\/+$/, "");
  if (!trimmed) {
    return null;
  }
  return trimmed.replace(/\/api(?:\/marketplace|\/auth)?$/, "");
}

// New marketplace (paxeer-network One / dex-creator) endpoints. Auth routes live
// under /api/auth while marketplace routes live under /api/marketplace, so
// the two bases must be derived from the same origin separately.
function configuredBase(value, key) {
  if (!value) return undefined;
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) {
    throw new Error(`Invalid ${key}`);
  }
  return value;
}

const MARKETPLACE_API_ORIGIN = configuredBase(
  toApiOrigin(process.env.PAXEER_NETWORK_API_URL), "PAXEER_NETWORK_API_URL"
);
const MARKETPLACE_WEB_BASE_URL = configuredBase(
  process.env.PAXEER_NETWORK_WEB_URL?.trim().replace(/\/+$/, ""), "PAXEER_NETWORK_WEB_URL"
);
const api = (path) => MARKETPLACE_API_ORIGIN && MARKETPLACE_API_ORIGIN + path;
const web = (path) => MARKETPLACE_WEB_BASE_URL && MARKETPLACE_WEB_BASE_URL + path;

const MARKETPLACE_API_BASE_URL = api("/api/marketplace");
const AUTH_API_BASE_URL = api("/api/auth");
const MARKETPLACE_WEB_LOGIN_URL = web("/en/cli/login");
const MARKETPLACE_WEB_BROWSE_URL = web("/en/marketplace");
const MARKETPLACE_WEB_LISTINGS_URL = web("/en/marketplace-listings");
const MARKETPLACE_API_PLUGINS_URL = api("/api/marketplace/plugins");
const MARKETPLACE_API_PLUGINS_SUBMIT_URL = api("/api/marketplace/plugins/submit");
const MARKETPLACE_API_MY_PLUGINS_URL = api("/api/marketplace/my-plugins");
/**
 * Build plugin detail endpoint for plugin-level operations.
 * @param {string} pluginId
 * @returns {string}
 */
function getMarketplaceApiPluginUrl(pluginId) {
  if (!MARKETPLACE_API_PLUGINS_URL) throw new Error("Missing PAXEER_NETWORK_API_URL");
  return `${MARKETPLACE_API_PLUGINS_URL}/${encodeURIComponent(pluginId)}`;
}

const CLI_CALLBACK_PORT = 9876;
const CLI_LOGIN_TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes

/** GitHub shorthand for https://github.com/PaxeerNetworkNetwork/paxeer-network-skills (Vercel skills CLI). */
const PAXEER_NETWORK_SKILLS_REPO = "PaxeerNetworkNetwork/paxeer-network-skills";

/** Default skill IDs from paxeer-network-skills README (install all four non-interactively). */
const PAXEER_NETWORK_PLUGIN_SKILL_NAMES = [
  "paxeer-network-plugin-create",
  "paxeer-network-plugin-write",
  "paxeer-network-plugin-add",
  "paxeer-network-plugin-submit",
];

/** Default MCP server key in mcpServers (matches @paxeer-network/sdk-docs install --name default). */
const DEFAULT_PAXEER_NETWORK_SDK_DOCS_MCP_NAME = "paxeer-network-sdk-docs";

module.exports = {
  CLI_BIN_NAME,
  INTERCEPTOR_TARGETS,
  MODULE_TYPES,
  MARKETPLACE_API_ORIGIN,
  MARKETPLACE_API_BASE_URL,
  AUTH_API_BASE_URL,
  MARKETPLACE_WEB_BASE_URL,
  MARKETPLACE_WEB_LOGIN_URL,
  MARKETPLACE_WEB_BROWSE_URL,
  MARKETPLACE_WEB_LISTINGS_URL,
  MARKETPLACE_API_PLUGINS_URL,
  MARKETPLACE_API_PLUGINS_SUBMIT_URL,
  MARKETPLACE_API_MY_PLUGINS_URL,
  getMarketplaceApiPluginUrl,
  CLI_CALLBACK_PORT,
  CLI_LOGIN_TIMEOUT_MS,
  PAXEER_NETWORK_SKILLS_REPO,
  PAXEER_NETWORK_PLUGIN_SKILL_NAMES,
  DEFAULT_PAXEER_NETWORK_SDK_DOCS_MCP_NAME,
};
