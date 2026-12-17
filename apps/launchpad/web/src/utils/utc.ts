/** Absolute timestamps use UTC on both the server and the device. */
export function formatUtc(value: Date | string | number): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : '—';
}
