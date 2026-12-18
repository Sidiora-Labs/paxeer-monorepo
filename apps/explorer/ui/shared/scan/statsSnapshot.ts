// The list and stats requests can land on opposite sides of a block.
export function consensusHeight(total: string | number | undefined | null, newest?: number) {
  if (total == null) {
    return newest;
  }

  return Math.max(Number(total), newest ?? 0);
}

export function statsRefreshDelay(gasDelay?: number | null) {
  return gasDelay && gasDelay > 0 ? Math.min(gasDelay, 30_000) : 30_000;
}
