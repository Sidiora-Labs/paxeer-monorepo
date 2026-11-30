import { z } from 'zod';
import { TOOL_NAMES, TOOL_DESCRIPTIONS, TOOL_SCHEMAS } from './tools.js';
import { DEPLOYMENT } from './contracts.js';
import { launchpadPreset } from './preset.js';

export const AGENT_KIT_PACKAGE = Object.freeze({ name: '@kindle/agent-kit', version: '0.1.0' });
export const AGENT_KIT_ENTRY = Object.freeze({
  command: 'node',
  args: ['sdk/launchpad/packages/agent-kit/dist/mcp.js'],
});
export const AGENT_KIT_ENVIRONMENT = Object.freeze({
  gatewayUrl: 'KINDLE_GATEWAY_URL',
  dataUrl: 'KINDLE_DATA_URL',
  keyFile: 'KINDLE_AGENT_KEY_FILE',
});

export function agentInterfaceDescription() {
  const preset = launchpadPreset({
    ownerWallet: DEPLOYMENT.router,
    maxTxValueWei: '0',
    maxDailyValueWei: '0',
    maxApproveWei: '0',
    budgetCapWei: '1',
    expiresInSeconds: 1,
  });
  return {
    documentVersion: 1,
    session: {
      challengePath: '/v1/agent/auth/challenge',
      verifyPath: '/v1/agent/auth/verify',
      tokenScope: 'read',
      authorization: 'The session token permits reads only; every write requires a request signed with the agent key.',
      statePath: '/v1/agent/me',
    },
    limits: {
      policyFields: Object.keys(preset.policy),
      ruleFields: [...new Set(preset.rules.flatMap(rule => Object.keys(rule)))],
      budgetFields: Object.keys(preset.budget),
      enforcement: 'The owner sets these values, and the wallet gateway refuses calls outside them.',
    },
    owner: {
      path: '/agents',
      actions: ['claim', 'set_limits', 'fund', 'freeze', 'sweep'],
    },
    package: { ...AGENT_KIT_PACKAGE },
    entry: { command: AGENT_KIT_ENTRY.command, args: [...AGENT_KIT_ENTRY.args] },
    environment: { ...AGENT_KIT_ENVIRONMENT },
    tools: TOOL_NAMES.map(name => {
      const inputSchema = z.toJSONSchema(TOOL_SCHEMAS[name], { target: 'draft-7', io: 'input' });
      delete inputSchema.$schema;
      return {
        name,
        description: TOOL_DESCRIPTIONS[name],
        inputSchema: { ...inputSchema, type: 'object' as const },
      };
    }),
  };
}
