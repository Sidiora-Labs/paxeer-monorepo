export * from './policy.js';
export * from './revoke.js';
export * from './create.js';
export * from './activity.js';

import { createPolicyPlan, evoSwapPreset, validatePolicyEdit } from './policy.js';
import { createRevokePlan, resumeRevokePlan } from './revoke.js';
import { createAgentPlan } from './create.js';
import { formatAgentActivity, readAgentActivity } from './activity.js';

export const agentPlans = {
  policy: createPolicyPlan,
  presets: evoSwapPreset,
  validatePolicyEdit,
  revoke: createRevokePlan,
  resumeRevoke: resumeRevokePlan,
  create: createAgentPlan,
  activity: readAgentActivity,
  formatActivity: formatAgentActivity,
} as const;
