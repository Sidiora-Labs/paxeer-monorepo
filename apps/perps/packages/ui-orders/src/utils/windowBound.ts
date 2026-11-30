export function orderListCutAtBound(meta: unknown): boolean {
  return (
    typeof meta === "object" &&
    meta !== null &&
    "cut_at_window_bound" in meta &&
    meta.cut_at_window_bound === true
  );
}
