/** Fills `{name}` places of a catalogue sentence. */
export function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? values[key] : match
  );
}

export const SWAP_REVIEW_WORDS = {
  approval: 'Approval',
  approvalAmount: 'Allow {amount} {symbol} for this swap',
  approveAndSwap: 'Approve and swap',
  checkingApproval: 'Checking approval',
  retryApproval: 'Retry',
  approvalUnavailable: 'Token approval is not available',
  approvalReadFailed: 'Your token allowance could not be checked. Try again.',
  exactApprovalUnavailable: 'This route cannot approve only the swap amount. Choose another route.',
} as const;
