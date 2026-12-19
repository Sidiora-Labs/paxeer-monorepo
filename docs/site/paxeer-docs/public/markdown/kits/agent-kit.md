<!-- Source: https://docs.paxeer.app/kits/agent-kit/ -->

# Agent kit

List the available incipio tools before granting an agent access.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `@kindle/agent-kit`. The current workspace manifest is private.

```
npm init -y
npm install @kindle/agent-kit
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { TOOL_NAMES } from '@kindle/agent-kit'
console.log(TOOL_NAMES)
```

## Main calls

Use `TOOL_SCHEMAS` to inspect inputs and `invokeTool` with a configured `LaunchpadAgentKit` to dispatch an approved operation.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/agent-kit`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
