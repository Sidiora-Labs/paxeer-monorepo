<!-- Source: https://docs.paxeer.app/kits/agent/ -->

# Agent middleware

Apply budgets and receipt checks to agent spending.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Publication is planned for the next release of `@sidiora/layerx-agent-middleware`.

```
npm init -y
npm install @sidiora/layerx-agent-middleware
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { platform_mw_agent } from '@sidiora/layerx-agent-middleware'
console.log(platform_mw_agent())
```

## Main calls

`platform_mw_agent()` identifies the installed adapter. Use `AgentMiddleware` to connect your application transport.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `services/platform/middleware/agent`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
