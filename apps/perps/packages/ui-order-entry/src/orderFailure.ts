export function shouldShowGenericOrderFailureToast(
  result: { success?: boolean; message?: unknown },
  getErrorMsg: (key: "order_quantity" | "order_price") => string,
): boolean {
  return Boolean(
    !result.success &&
    result.message &&
    !getErrorMsg("order_quantity") &&
    !getErrorMsg("order_price"),
  );
}
