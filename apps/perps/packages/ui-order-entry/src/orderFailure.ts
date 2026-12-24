export function shouldShowGenericOrderFailureToast(result: {
  success?: boolean;
  message?: unknown;
}): boolean {
  // Field validation rejects before submit returns a result, so a result with
  // a message is always an execution refusal that must remain visible.
  return Boolean(!result.success && result.message);
}
