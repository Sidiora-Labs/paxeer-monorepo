import { assertAgentAmount, assertAgentDid } from './policy.js';

export interface AgentActivity {
  did: string;
  events: {
    kind: string;
    to_address: string | null;
    value_wei: string;
    tx_hash: string | null;
    created_at: string;
  }[];
}

export interface AgentActivityClient {
  activity(did: string): Promise<AgentActivity>;
}

export interface FormattedAgentActivity {
  kind: string;
  label: string;
  to: string | null;
  valueWei: string;
  valuePax: string;
  txHash: string | null;
  createdAt: string;
}

export function formatAgentActivity(activity: AgentActivity): FormattedAgentActivity[] {
  const labels: Record<string, string> = {
    transaction: 'Transaction', message: 'Message signed', typed_data: 'Typed data signed',
  };
  return activity.events.map((event) => {
    assertAgentAmount(event.value_wei, 'value_wei');
    const value = BigInt(event.value_wei);
    const fraction = (value % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '');
    const date = new Date(event.created_at);
    if (!Number.isFinite(date.getTime())) throw new Error('Invalid agent activity timestamp');
    return {
      kind: event.kind,
      label: Object.hasOwn(labels, event.kind) ? labels[event.kind]! : event.kind,
      to: event.to_address,
      valueWei: event.value_wei,
      valuePax: `${value / 10n ** 18n}${fraction ? `.${fraction}` : ''}`,
      txHash: event.tx_hash,
      createdAt: date.toISOString(),
    };
  });
}

export async function readAgentActivity(owner: AgentActivityClient, did: string): Promise<FormattedAgentActivity[]> {
  assertAgentDid(did);
  const activity = await owner.activity(did);
  if (activity.did !== did) throw new Error('Agent activity DID mismatch');
  return formatAgentActivity(activity);
}
