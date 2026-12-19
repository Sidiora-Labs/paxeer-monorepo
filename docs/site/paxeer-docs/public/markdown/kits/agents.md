<!-- Source: https://docs.paxeer.app/kits/agents/ -->

# Agent integrations

Connect agent tools to an authenticated transport.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

The next release will include `@sidiora/layerx-agent-integrations`.

```
npm init -y
npm install @sidiora/layerx-agent-integrations
```

## Quickstart

Use Node.js 22 in an empty directory. Save this as `check.mjs` and run `node check.mjs`.

```
import { DECLARED_KEYS } from '@sidiora/layerx-agent-integrations'
console.log(DECLARED_KEYS)
```

## Main calls

Use `readDeclaredConfig` to validate configuration and `authenticatedAgentTransport` to attach authorization.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/integrations/agents`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
