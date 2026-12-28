/**
 * Vendored from `@paxeer/wallet` v0.1.0. See ./types.ts for vendoring policy.
 *
 * `PaxeerWallet` — drop-in client for any Paxeer-network app.
 *
 * Lifecycle:
 *   1. `signInWith{Email,OAuth}()` runs the Supabase auth flow.
 *   2. After the user returns with a valid session, the SDK auto-provisions a
 *      wallet on first call to `getWallet()` / `sendTransaction()` if needed.
 *   3. All signing happens on the API server; the SDK never sees key material.
 */

import {
  createClient,
  type AuthChangeEvent,
  type Session,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";
import {
  PaxeerWalletError,
  type ChainInfo,
  type Challenge,
  type Confirmation,
  type SpendLimits,
  type PaxeerWalletConfig,
  type PublicWallet,
  type SendTxResponse,
  type SignMessageResponse,
  type SignTxResponse,
  type SigningSession,
  type SignTypedDataResponse,
  type TypedDataPayload,
  type TxRequest,
} from "./types";

export * from "./types";
export * from "./agents";
import type {
  OwnedAgent, AgentDetail, AgentPolicy, AgentRuleInput, AgentRule,
  AgentBudgetInput, AgentBudget, AgentActivity, AgentTransfer, AgentTransferResult,
  AgentClaim, AgentClaimResult, AgentChallenge, AgentVerification,
  AgentVerificationResult, AgentProvisionResult, AgentRequestHeaders,
} from "./agents";

export type OAuthProvider = "google" | "github";

export class PaxeerWallet {
  readonly supabase: SupabaseClient;
  private readonly apiUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: PaxeerWalletConfig) {
    if (!config.apiUrl) throw new Error("PaxeerWallet: apiUrl required");
    if (!config.supabaseUrl)
      throw new Error("PaxeerWallet: supabaseUrl required");
    if (!config.supabaseAnonKey)
      throw new Error("PaxeerWallet: supabaseAnonKey required");

    this.apiUrl = config.apiUrl.replace(/\/$/, "");
    this.fetchImpl = config.fetch ?? globalThis.fetch.bind(globalThis);
    this.supabase = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      global: {
        fetch: (input, options) => fetch(input, {
          ...options,
          signal: options?.signal
            ? AbortSignal.any([options.signal, AbortSignal.timeout(10000)])
            : AbortSignal.timeout(10000),
        }),
      },
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: typeof window !== "undefined" && window.location.pathname === "/auth/callback",
      },
    });
  }

  // ───────────────────────────────────────────────────────────── Auth ─────

  /** Send a magic-link email to start passwordless sign-in. */
  signInWithEmail(
    email: string,
    redirectTo?: string,
  ): Promise<{ error: Error | null }> {
    return this.supabase.auth
      .signInWithOtp({
        email,
        options: redirectTo ? { emailRedirectTo: redirectTo } : undefined,
      })
      .then((r) => ({ error: r.error }));
  }

  verifyEmailCode(email: string, token: string) {
    return this.supabase.auth.verifyOtp({ email, token, type: "email" });
  }

  /** Begin OAuth sign-in. Browser will redirect to the provider. */
  async signInWithOAuth(
    provider: OAuthProvider,
    redirectTo?: string,
  ): Promise<void> {
    const { error } = await this.supabase.auth.signInWithOAuth({
      provider,
      options: redirectTo ? { redirectTo } : undefined,
    });
    if (error) throw new PaxeerWalletError(error.message, "OAUTH_FAILED");
  }

  signOut(): Promise<void> {
    return this.supabase.auth.signOut({ scope: "local" }).then(() => undefined);
  }

  async getSession(): Promise<Session | null> {
    const { data } = await this.supabase.auth.getSession();
    return data.session ?? null;
  }

  async getUser(): Promise<User | null> {
    const { data } = await this.supabase.auth.getUser();
    return data.user ?? null;
  }

  /**
   * Subscribe to auth state changes. Returns an unsubscribe function.
   */
  onAuthStateChange(
    cb: (event: AuthChangeEvent, session: Session | null) => void,
  ): () => void {
    const { data } = this.supabase.auth.onAuthStateChange(cb);
    return () => data.subscription.unsubscribe();
  }

  // ─────────────────────────────────────────────────────────── Wallet ─────

  /**
   * Get the current user's wallet. Auto-provisions on first call.
   * Throws if the user is not signed in.
   */
  private lookup?: { binding: SigningSession; result: ReturnType<PaxeerWallet["loadWallet"]> };

  async getWallet(expected?: SigningSession) {
    if (!expected) return this.loadWallet();
    expected.assertCurrent();
    // Never share a pending lookup across sign-out and re-entry, even
    // if the auth service happens to return the same token.
    try {
      this.lookup?.binding.assertCurrent();
    } catch {
      this.lookup = undefined;
    }
    if (!this.lookup || this.lookup.binding.accessToken !== expected.accessToken ||
        this.lookup.binding.userId !== expected.userId) {
      const result = this.loadWallet(expected);
      this.lookup = { binding: expected, result };
    }
    const lookup = this.lookup;
    try {
      const value = await lookup.result;
      expected.assertCurrent();
      return value;
    } finally {
      if (this.lookup === lookup) this.lookup = undefined;
    }
  }

  private async loadWallet(
    expected?: SigningSession,
  ): Promise<{ wallet: PublicWallet; chain: ChainInfo }> {
    const me = await this.callJson<{ wallet: PublicWallet; chain: ChainInfo }>(
      "GET",
      "/v1/wallet/me",
      undefined,
      expected,
    ).catch((err: PaxeerWalletError) =>
      err.status === 404 ? null : Promise.reject(err),
    );
    if (me) return me;

    // No wallet yet — provision then fetch.
    await this.callJson<{ wallet: PublicWallet }>(
      "POST",
      "/v1/wallet/provision",
      undefined,
      expected,
    );
    return this.callJson<{ wallet: PublicWallet; chain: ChainInfo }>(
      "GET",
      "/v1/wallet/me",
      undefined,
      expected,
    );
  }

  spendLimits(): Promise<SpendLimits> {
    return this.callJson("GET", "/v1/wallet/spend-limits");
  }

  requestCode(payment: TxRequest | TypedDataPayload, expected: SigningSession): Promise<Challenge> {
    return this.callJson("POST", "/v1/wallet/spend-confirmations",
      "primaryType" in payment ? { typed_data: payment } : { tx: serialize(payment) },
      expected);
  }

  /** Sign a transaction without broadcasting. Returns serialized signed tx hex. */
  signTransaction(
    tx: TxRequest,
    expected?: SigningSession,
    confirmation?: Confirmation,
  ): Promise<SignTxResponse> {
    return this.callJson<SignTxResponse>(
      "POST",
      "/v1/wallet/sign",
      { tx: serialize(tx), confirmation },
      expected,
    );
  }

  /** Sign + broadcast in one round-trip. Returns the tx hash. */
  sendTransaction(
    tx: TxRequest,
    expected?: SigningSession,
    confirmation?: Confirmation,
  ): Promise<SendTxResponse> {
    return this.callJson<SendTxResponse>(
      "POST",
      "/v1/wallet/send",
      { tx: serialize(tx), confirmation },
      expected,
    );
  }

  /** EIP-191 personal_sign over a message string. */
  signMessage(
    message: string,
    expected?: SigningSession,
  ): Promise<SignMessageResponse> {
    return this.callJson<SignMessageResponse>(
      "POST",
      "/v1/wallet/sign-message",
      { message },
      expected,
    );
  }

  signTypedData(
    typedData: TypedDataPayload,
    expected?: SigningSession,
    confirmation?: Confirmation,
  ): Promise<SignTypedDataResponse> {
    return this.callJson<SignTypedDataResponse>(
      "POST",
      "/v1/wallet/sign-typed-data",
      { typedData, confirmation },
      expected,
    );
  }

  listAgents(expected: SigningSession): Promise<{ agents: OwnedAgent[] }> {
    return this.callJson("GET", "/v1/agents", undefined, expected);
  }

  getAgent(did: string, expected: SigningSession): Promise<AgentDetail> {
    return this.callJson("GET", this.agentPath(did), undefined, expected);
  }

  claimAgent(did: string, claim: AgentClaim, expected: SigningSession): Promise<AgentClaimResult> {
    return this.callJson("POST", `${this.agentPath(did)}/claim`, claim, expected);
  }

  updateAgentPolicy(did: string, policy: Partial<AgentPolicy>, expected: SigningSession): Promise<{ did: string; policy: AgentPolicy }> {
    return this.callJson("PUT", `${this.agentPath(did)}/policy`, policy, expected);
  }

  setAgentFrozen(did: string, frozen: boolean, expected: SigningSession): Promise<{ did: string; is_frozen: boolean }> {
    return this.callJson("POST", `${this.agentPath(did)}/${frozen ? "freeze" : "unfreeze"}`, undefined, expected);
  }

  addAgentRule(did: string, rule: AgentRuleInput, expected: SigningSession): Promise<{ rule: AgentRule }> {
    return this.callJson("POST", `${this.agentPath(did)}/rules`, rule, expected);
  }

  deleteAgentRule(did: string, id: string, expected: SigningSession): Promise<{ deleted: boolean }> {
    return this.callJson("DELETE", `${this.agentPath(did)}/rules/${encodeURIComponent(id)}`, undefined, expected);
  }

  addAgentBudget(did: string, budget: AgentBudgetInput, expected: SigningSession): Promise<{ budget: AgentBudget }> {
    return this.callJson("POST", `${this.agentPath(did)}/budgets`, budget, expected);
  }

  deleteAgentBudget(did: string, id: string, expected: SigningSession): Promise<{ deactivated: boolean }> {
    return this.callJson("DELETE", `${this.agentPath(did)}/budgets/${encodeURIComponent(id)}`, undefined, expected);
  }

  fundAgent(did: string, transfer: AgentTransfer, expected: SigningSession): Promise<AgentTransferResult> {
    return this.callJson("POST", `${this.agentPath(did)}/fund`, transfer, expected);
  }

  sweepAgent(did: string, transfer: AgentTransfer, expected: SigningSession): Promise<AgentTransferResult> {
    return this.callJson("POST", `${this.agentPath(did)}/sweep`, transfer, expected);
  }

  agentActivity(did: string, expected: SigningSession): Promise<{ did: string; events: AgentActivity[] }> {
    return this.callJson("GET", `${this.agentPath(did)}/activity`, undefined, expected);
  }

  agentChallenge(did: string): Promise<AgentChallenge> {
    return this.requestJson("POST", "/v1/agent/auth/challenge", { did });
  }

  verifyAgent(body: AgentVerification): Promise<AgentVerificationResult> {
    return this.requestJson("POST", "/v1/agent/auth/verify", body);
  }

  provisionAgent(headers: AgentRequestHeaders, body: { bind_signature?: string }): Promise<AgentProvisionResult> {
    return this.requestJson("POST", "/v1/agent/provision", body, { ...headers });
  }

  private agentPath(did: string): string {
    if (!/^did:matrix:[A-Za-z0-9_-]{1,128}:[0-9a-f]{16}$/.test(did))
      throw new PaxeerWalletError("Enter a valid agent DID.", "INVALID_DID");
    return `/v1/agents/${encodeURIComponent(did)}`;
  }

  // ─────────────────────────────────────── Internal — auth-bearing fetch ─

  private async callJson<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    body?: unknown,
    expected?: SigningSession,
  ): Promise<T> {
    const session = await this.getSession();
    expected?.assertCurrent();
    if (
      expected &&
      (session?.user.id !== expected.userId ||
        session.access_token !== expected.accessToken)
    ) {
      throw new PaxeerWalletError(
        "the wallet session changed",
        "SESSION_CHANGED",
        401,
      );
    }
    if (!session?.access_token) {
      throw new PaxeerWalletError("not_authenticated", "NO_SESSION", 401);
    }
    const payload = await this.requestJson<T>(method, path, body, {
      Authorization: `Bearer ${session.access_token}`,
    }, path === "/v1/wallet/send" ? expected?.batch?.signal : undefined);
    if (expected) {
      const current = await this.getSession();
      expected.assertCurrent();
      if (
        current?.user.id !== expected.userId ||
        current.access_token !== expected.accessToken
      ) {
        throw new PaxeerWalletError(
          "the wallet session changed",
          "SESSION_CHANGED",
          401,
        );
      }
    }
    return payload as T;
  }

  private async requestJson<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    signal = AbortSignal.timeout(12000),
  ): Promise<T> {
    const res = await this.fetchImpl(`${this.apiUrl}${path}`, {
      method,
      signal,
      headers: {
        ...headers,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }

    if (!res.ok) {
      const code =
        typeof payload === "object" && payload && "error" in payload
          ? String((payload as { error: unknown }).error)
          : `HTTP_${res.status}`;
      const message =
        typeof payload === "object" && payload && "message" in payload
          ? String((payload as { message: unknown }).message)
          : `request failed: ${res.status}`;
      throw new PaxeerWalletError(message, code, res.status, payload, res.headers?.get("retry-after"));
    }
    return payload as T;
  }

}

function serialize(tx: TxRequest): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (tx.to !== undefined) out.to = tx.to;
  if (tx.value !== undefined) out.value = bigintToString(tx.value);
  if (tx.data !== undefined) out.data = tx.data;
  if (tx.gas !== undefined) out.gas = bigintToString(tx.gas);
  if (tx.maxFeePerGas !== undefined)
    out.maxFeePerGas = bigintToString(tx.maxFeePerGas);
  if (tx.maxPriorityFeePerGas !== undefined)
    out.maxPriorityFeePerGas = bigintToString(tx.maxPriorityFeePerGas);
  if (tx.nonce !== undefined) out.nonce = tx.nonce;
  if (tx.chainId !== undefined) out.chainId = tx.chainId;
  return out;
}

function bigintToString(v: string | bigint): string {
  return typeof v === "bigint" ? v.toString() : v;
}
