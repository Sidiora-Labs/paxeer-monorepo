export const edition = "2026-12-01";
const day = 86_400_000;

export function monitorPlaceAge() {
  function check() {
    if (Date.now() - Date.parse(edition) > 45 * day)
      console.warn(
        `Place table ${edition} is over 45 days old. Refresh the table.`,
      );
  }
  check();
  return setInterval(check, day).unref();
}
