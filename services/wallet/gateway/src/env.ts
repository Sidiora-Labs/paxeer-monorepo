import { isIP } from 'node:net';
import { z } from 'zod';
import { compileOrigin } from './cors.js';

export { compileOrigin };

export const WALLET_AUTHORIZATION_DELEGATES = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((address) => address.trim().toLowerCase())
      .filter(Boolean)
  )
  .refine(
    (addresses) => addresses.every((address) => /^0x[0-9a-f]{40}$/.test(address)),
    'WALLET_AUTHORIZATION_DELEGATES must be a comma-separated list of 0x addresses'
  );

/**
 * Parse LAYERX_TRUSTED_PROXIES: a comma-separated list of proxy addresses or
 * CIDR ranges whose X-Forwarded-For hops are trusted. The client address is
 * the rightmost hop not in this list.
 */
export function parseTrustedProxies(value: string): string[] {
  return value
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)
    .map((entry) => {
      const [addr = '', prefix, extra] = entry.split('/');
      const family = isIP(addr);
      const max = family === 4 ? 32 : 128;
      const prefixOk = prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= max);
      if (family === 0 || extra !== undefined || !prefixOk) {
        throw new Error(`LAYERX_TRUSTED_PROXIES: invalid address or CIDR ${JSON.stringify(entry)}`);
      }
      return entry;
    });
}

export function parseSealedKeyBinding(value?: string): boolean {
  return value === 'on';
}

export const RPC_URLS = z
  .string()
  .default('https://api-mainnet-beta.paxeer.network')
  .transform((s) =>
    s
      .split(',')
      .map((url) => url.trim())
      .filter(Boolean)
  )
  .refine(
    (urls) =>
      urls.length > 0 &&
      urls.every((value) => {
        try {
          const url = new URL(value);
          return ['http:', 'https:'].includes(url.protocol) && !/\s/.test(value);
        } catch {
          return false;
        }
      }),
    'RPC_URLS must be a non-empty comma-separated list of http(s) URLs'
  );

/**
 * Environment schema. Validated once at startup; every other module imports
 * the parsed `env` object instead of touching `process.env` directly.
 */
export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(8787),
    LAYERX_TRUSTED_PROXIES: z
      .string()
      .default('')
      .transform((s, ctx) => {
        try {
          return parseTrustedProxies(s);
        } catch (err) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: (err as Error).message });
          return z.NEVER;
        }
      }),
    LAYERX_TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(8).default(0),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    CORS_ORIGINS: z
      .string()
      .min(1, 'CORS_ORIGINS is required')
      .transform((s) =>
        s
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean)
          .map(compileOrigin)
      ),

    // Supabase is used ONLY for JWT issuance / user identity. The API verifies
    // tokens locally using Supabase's published JWKS at
    // ${SUPABASE_URL}/auth/v1/.well-known/jwks.json — fetched once at boot and
    // cached in memory. No JWT secret or service-role key is needed.
    // If Supabase is down, already-issued tokens keep working until they expire
    // (~1h). Cached JWKS keeps signature verification working through outages.
    SUPABASE_URL: z.string().url(),
    WALLET_IDENTITY_BINDING_TENANT: z.string().min(1).max(1024).optional(),
    WALLET_IDENTITY_BINDING_PRIVATE_KEY_FILE: z.string().min(1).optional(),

    // Postgres we own. Wallet rows and signature audit live here.
    // Connection string with credentials, supplied only through the environment.
    DATABASE_URL: z.string().url(),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(20),

    WALLET_MASTER_KEY: z
      .string()
      .min(1, 'WALLET_MASTER_KEY is required')
      .refine((v) => {
        try {
          const buf = Buffer.from(v, 'base64');
          return buf.byteLength === 32;
        } catch {
          return false;
        }
      }, "WALLET_MASTER_KEY must decode to exactly 32 bytes (base64). Generate with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\""),
    WALLET_MASTER_KEY_VERSION: z.coerce.number().int().positive().default(1),

    HYPERPAXEER_CHAIN_ID: z.coerce.number().int().positive().default(125),
    HYPERPAXEER_RPC_URL: z.string().url().default('https://api-mainnet-beta.paxeer.network'),
    HYPERPAXEER_EXPLORER_URL: z.string().url().optional(),

    POLICY_MAX_TX_VALUE_WEI: z.coerce.bigint().nonnegative().default(1_000_000_000_000_000_000n),
    POLICY_MAX_DAILY_VALUE_WEI: z.coerce
      .bigint()
      .nonnegative()
      .default(10_000_000_000_000_000_000n),
    POLICY_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(60),

    // Number of worker processes to fork via node:cluster. Default 1 = single
    // process (matches dev/test). In production set to ~(vCPU - 2) to leave
    // headroom for Postgres, Caddy, mail. The 18-vCPU prod box runs 12.
    // Each worker is independent: shared-nothing memory, its own DB pool,
    // its own JWKS cache, its own in-process wallet lock. The OS round-robins
    // accepted TCP connections across workers automatically.
    API_WORKERS: z.coerce.number().int().positive().max(64).default(1),

    // -- Agent-native lane ----------------------------------------------------
    //
    // The agent lane lets a Matrix agent authenticate with its own ed25519 DID
    // key (challenge/verify) instead of borrowing a human's Supabase JWT, and
    // operate a dedicated kind='agent' wallet under an owner-controlled policy.
    //
    // AGENT_JWT_SECRET signs the short-lived agent_token (HS256) the API mints
    // after a successful DID verify. The API both mints AND verifies it, so a
    // symmetric secret is sufficient and self-contained. If unset, the agent
    // auth routes return 503 (lane disabled) — they never crash boot.
    AGENT_JWT_SECRET: z
      .string()
      .min(
        32,
        "AGENT_JWT_SECRET must be >=32 chars. Generate with: node -e \"console.log(require('crypto').randomBytes(48).toString('base64url'))\""
      )
      .optional(),
    // agent_token lifetime (seconds). Short by design — the agent re-auths via
    // challenge/verify on expiry. Default 15 min.
    AGENT_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().max(86_400).default(900),
    // Auth challenge nonce lifetime (seconds). The window between /challenge and
    // /verify. Short to bound replay surface. Default 2 min.
    AGENT_CHALLENGE_TTL_SECONDS: z.coerce.number().int().positive().max(3_600).default(120),

    // Safe-by-default: a newly-seen agent principal is created FROZEN and in
    // read_only mode until its owner raises the leash via the control plane.
    // Set AGENT_DEFAULT_FROZEN=false only in trusted single-tenant dev.
    AGENT_DEFAULT_FROZEN: z
      .enum(['true', 'false'])
      .default('true')
      .transform((s) => s === 'true'),
    AGENT_DEFAULT_MODE: z.enum(['read_only', 'trade_only', 'full']).default('read_only'),

    AGENT_REQUEST_MAX_TTL_SECONDS: z.coerce.number().int().positive().max(3_600).default(300),

    // Default per-agent caps used when a policy row leaves a field NULL. These
    // are the SAME knobs as the standard POLICY_* caps so behaviour is familiar;
    // an owner can override any of them per-agent through the control plane.
    AGENT_DEFAULT_MAX_TX_VALUE_WEI: z.coerce.bigint().nonnegative().default(0n),
    AGENT_DEFAULT_MAX_DAILY_VALUE_WEI: z.coerce.bigint().nonnegative().default(0n),
    AGENT_DEFAULT_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(30),
    // Cap on ERC-20 approve() amounts (wei). 0 = approvals disabled by default
    // (the safest posture: an owner must opt an agent into approvals). Set high
    // to allow, or leave 0 to force exact-amount approvals only via policy.
    AGENT_DEFAULT_MAX_APPROVE_WEI: z.coerce.bigint().nonnegative().default(0n),

    // -- Agent durable actions (high-level intent orchestrator) ---------------
    //
    // The agent-actions lane turns a one-shot signing request into a durable,
    // server-driven, idempotent operation: one POST (allowance-and-call) whose
    // approve → confirm → call → confirm sequence is owned by the
    // wallet, survives a client disconnect, and is polled via GET
    // /v1/agent/actions/:id. Every knob below is safe to leave at its default.

    // Block confirmations before an approval or call tx is treated as final.
    // Paxeer has instant CometBFT finality (no reorgs) so 1 is correct; kept
    // configurable for safety on other chains.
    ACTION_CONFIRMATIONS: z.coerce.number().int().nonnegative().default(1),
    // Max time (ms) the orchestrator waits for a single tx receipt before
    // parking the action in `reconciling` for the reconciler to pick up.
    ACTION_RECEIPT_TIMEOUT_MS: z.coerce.number().int().positive().default(90_000),
    // How often the background worker advances in-flight actions (ms).
    ACTION_WORKER_INTERVAL_MS: z.coerce.number().int().positive().default(3_000),
    // How often the boot reconciler re-sweeps for stalled non-terminal actions
    // (ms). Covers actions orphaned by a crash mid-flight.
    ACTION_RECONCILE_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
    // Deterministic fee-bump (percent) applied when REPLACING a provably-pending
    // stuck tx at a wedged nonce. 12% clears most min-bump rules in one step.
    ACTION_FEE_BUMP_PERCENT: z.coerce.number().int().min(10).max(100).default(12),
    // Bearer token for the operator-only admin routes (legacy wallet import).
    // When unset the admin routes are not mounted.
    GATEWAY_ADMIN_TOKEN: z.string().min(32, 'GATEWAY_ADMIN_TOKEN must be >=32 chars').optional(),

    WALLET_CUSTODY_INVENTORY_FILE: z.string().min(1).optional(),
    WALLET_CUSTODY_INVENTORY_REFRESH_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(30_000)
      .default(5_000),
    WALLET_CUSTODY_INVENTORY_PUBLIC_KEY_FILE: z.string().min(1).optional(),
    WALLET_AUTHORIZATION_DELEGATES,
    ATTESTOR_ENDPOINTS: z
      .string()
      .optional()
      .transform((s) =>
        (s ?? '')
          .split(',')
          .map((u) => u.trim())
          .filter(Boolean)
      )
      .refine(
        (urls) => urls.every((u) => /^https:\/\/[^\s/]+/.test(u)),
        'ATTESTOR_ENDPOINTS must be a comma-separated list of https URLs'
      ),
    ATTESTOR_CLIENT_CERT_FILE: z.string().min(1).optional(),
    ATTESTOR_CLIENT_KEY_FILE: z.string().min(1).optional(),
    ATTESTOR_CA_FILE: z.string().min(1).optional(),
    ATTESTOR_QUORUM: z.coerce.number().int().min(1).max(64).default(3),
    ATTESTOR_HEALTH_INTERVAL_MS: z.coerce.number().int().positive().default(5_000),
    ATTESTOR_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),

    RPC_URLS,
    CHAIN_RECEIPT_SOURCE: z.enum(['sequencer', 'evm']).default('sequencer'),
    SEQUENCER_RECEIPT_READS: z.coerce.number().int().min(1).max(10).default(3),
    SEQUENCER_RECEIPT_PAUSE_MS: z.coerce.number().int().min(0).max(5000).default(250),
    SEQUENCER_RECEIPT_TOTAL_MS: z.coerce.number().int().min(1).max(30000).default(1500),
    SEQUENCER_RPC_URL: z
      .string()
      .url('SEQUENCER_RPC_URL must be an http(s) URL')
      .refine((url) => /^https?:\/\/\S+$/i.test(url), 'SEQUENCER_RPC_URL must be an http(s) URL')
      .optional(),
    RPC_LAG_THRESHOLD_BLOCKS: z.coerce.number().int().nonnegative().default(20),
    RPC_HEALTH_INTERVAL_MS: z.coerce.number().int().positive().default(5_000),
    SEND_RESEND_WINDOW_SECONDS: z.coerce.number().int().positive().default(120),
    SEND_RECONCILE_MAX_ROWS: z.coerce.number().int().positive().default(200),
    RPC_TIMEOUT_MS: z.coerce.number().int().positive().default(8_000),

    WALLET_GAS_STATION_URL: z.string().url().optional(),
    WALLET_SEALED_KEY_BINDING: z.string().optional().transform(parseSealedKeyBinding),
    ACCOUNT_SETUP_GAS_CAP_WEI: z.coerce.bigint().nonnegative().default(10_000_000_000_000_000n),

    RATE_LIMIT_CLIENT_PER_MINUTE: z.coerce.number().int().positive().default(120),
    RATE_LIMIT_ACCOUNT_PER_MINUTE: z.coerce.number().int().positive().default(60),
  })
  .superRefine((v, ctx) => {
    if (v.LAYERX_TRUSTED_PROXY_HOPS > 0 && v.LAYERX_TRUSTED_PROXIES.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['LAYERX_TRUSTED_PROXY_HOPS'],
        message: 'LAYERX_TRUSTED_PROXY_HOPS and LAYERX_TRUSTED_PROXIES cannot both be configured',
      });
    }
    if (
      Boolean(v.WALLET_IDENTITY_BINDING_TENANT) !==
      Boolean(v.WALLET_IDENTITY_BINDING_PRIVATE_KEY_FILE)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['WALLET_IDENTITY_BINDING_PRIVATE_KEY_FILE'],
        message: 'wallet identity binding tenant and private key file must be configured together',
      });
    }
    if (v.ATTESTOR_ENDPOINTS.length === 0) return;
    for (const key of [
      'WALLET_IDENTITY_BINDING_PRIVATE_KEY_FILE',
      'WALLET_IDENTITY_BINDING_TENANT',
      'WALLET_CUSTODY_INVENTORY_FILE',
      'WALLET_CUSTODY_INVENTORY_PUBLIC_KEY_FILE',
      'ATTESTOR_CLIENT_CERT_FILE',
      'ATTESTOR_CLIENT_KEY_FILE',
      'ATTESTOR_CA_FILE',
    ] as const) {
      if (!v[key]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is required when ATTESTOR_ENDPOINTS is set`,
        });
      }
    }
    if (v.ATTESTOR_ENDPOINTS.length !== 5 || v.ATTESTOR_QUORUM !== 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ATTESTOR_ENDPOINTS'],
        message: 'wallet custody requires exactly five endpoints and threshold three',
      });
    }
  })
  .transform((v) => ({
    ...v,
    SEQUENCER_RPC_URL: v.SEQUENCER_RPC_URL ?? v.RPC_URLS[0]!,
  }));

export type Env = z.infer<typeof EnvSchema>;

let parsed: Env | null = null;

export function loadEnv(): Env {
  if (parsed) return parsed;
  const result = EnvSchema.safeParse(process.env);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    // eslint-disable-next-line no-console
    console.error(`\n[env] Invalid environment configuration:\n${issues}\n`);
    process.exit(1);
  }
  parsed = result.data;
  return parsed;
}

export const env = loadEnv();
