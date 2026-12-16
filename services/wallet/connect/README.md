# Wallet connection broker

The broker serves C11 for chain 125 and every account kind. Wallets sign their own
SIWE proofs and dApp requests. The broker stores neither wallet keys nor gateway
bearers. Its ES256 key is used only to issue account sign-in tokens.

## Routes

All account routes require a bearer sign-in token except the two sign-in routes.
Bodies reject unknown fields.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /v1/connect/auth/challenge | Account SIWE challenge, valid for ten minutes |
| POST | /v1/connect/auth/verify | Verify proof and issue a twelve-hour token |
| GET | /.well-known/jwks.json | Public token verification keys |
| POST | /v1/connect/pairings | Pair from paste, scan or deep link |
| GET | /v1/connect/events | Account events with pending-item replay on reconnect |
| POST | /v1/connect/proposals/:id/approve | Approve the signed-in account and requested methods |
| POST | /v1/connect/proposals/:id/reject | Refuse a proposal with code 4001 |
| POST | /v1/connect/requests/:id/respond | Deliver the wallet result or error |
| GET | /v1/connect/sessions | List this account's live sessions |
| DELETE | /v1/connect/sessions/:topic | Revoke one session and disconnect the dApp |
| DELETE | /v1/connect/sessions | Revoke this account's sessions |
| POST | /internal/v1/pairings | Pair with the browser controller's verified origin |
| GET | /healthz | Service health |
| GET | /readyz | Database and adapter readiness |

The internal route accepts only the configured controller token in the
Authorization bearer header, compared in constant time. The controller must use
the same setting. It does not accept an account token for this operation.

The event stream supports Last-Event-ID and replays still-pending proposals and
requests after reconnect. Tokens remain subject to expiry while streaming.
Allowed methods are eth_sendTransaction, personal_sign, eth_signTypedData_v4,
wallet_switchEthereumChain for chain 125, eth_accounts and eth_chainId.
Other methods and chains receive 4200. Requests expire after at most five minutes.

The first answer is persisted before delivery and cannot be replaced. Failed
relay deliveries retry the stored answer, including after service restart.
The relay adapter must acknowledge delivery and treat topic plus request id as
an idempotency key, including when an acknowledgement is lost. Acknowledged
answers are not resent. A failed pending-request reply does not bypass session
disconnection. Database row locks serialize response delivery across instances.

## Settings

| Setting | Purpose |
| --- | --- |
| PORT | Listener port; defaults to 3101 |
| CONNECT_DATABASE_URL | Broker database connection |
| CONNECT_INTERNAL_TOKEN | Shared browser controller authentication |
| CONNECT_TOKEN_PRIVATE_KEY | ES256 token signing key in PKCS8 PEM format |
| CONNECT_TOKEN_KEY_ID | Public verification key identifier |
| CONNECT_ALLOWED_ORIGINS | Comma-separated CORS origins |
| WALLETCONNECT_PROJECT_ID | Relay adapter configuration |
| CONNECT_WALLETCONNECT_RELAY_URL | Relay endpoint configuration |
| CONNECT_RISK_BLOCKLIST_URL | Risk assessor blocklist configuration |
| CONNECT_RISK_RPC_URL | Risk assessor simulation configuration |

Supply private settings through the service environment. Do not commit values.
The default CORS origins are the Paxport wallet and EvoSwap application origins.
The entry point builds the service using createWalletConnectAdapter(config) and
createRiskAssessor(config). The relay factory selects the WalletConnect adapter
when WALLETCONNECT_PROJECT_ID is nonblank. The risk factory selects the assessor
when CONNECT_RISK_RPC_URL is a valid HTTP or HTTPS URL. Without those settings,
the corresponding factory returns an unavailable implementation. Constructing
the adapters opens no remote connections; readiness requires both adapters and
the database to be available.

The migration is loaded from src/db/migrations/001_connect.sql relative to the
package root in both source and compiled execution. Ship that file with dist.

## Local verification

Use Node 24 and the package manager pinned in package.json. Run the package type
check and its five test files through the service's local database wrapper. The
wrapper creates one temporary PostgreSQL 16 cluster for the suite and removes it
when the command finishes. Each test uses an isolated schema and removes it after
closing the service. Tests require CONNECT_DATABASE_URL supplied by the wrapper
or a dedicated loopback database; missing or nonlocal connections are refused.

Tests generate account keys, token signing keys, controller tokens and pairing
material for each run. Credential-bearing URL fixtures are also generated at
runtime. Relay and risk doubles keep the cases independent of external services.
