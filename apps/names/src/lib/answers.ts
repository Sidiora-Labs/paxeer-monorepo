export const answers = {
  invalid_site_host: 'Use 3 to 63 ASCII letters or digits before .pax, with hyphens only between them.',
  idn_name: 'This server does not show names that begin with xn--, because browsers display them as different letters.',
  subname: 'This server shows sites for second-level .pax names only.',
  never_made: 'This name has never been registered.',
  name_has_no_site: 'No site is published for this name.',
  name_ended: 'This registration and its grace period have ended.',
  parent_changed_hands: 'The parent name changed hands.',
  resolver_elsewhere: 'This name uses a different resolver.',
  names_not_active: 'The name service is not active on this network.',
  chain_behind: 'The network data is too old to verify this site.',
  proof_rate_limited: 'The name service is limiting proof requests.',
  verification_timeout: 'The name service took too long to verify this site.',
  verification_busy: 'The name service is busy. Please try again.',
  wrong_chain: 'The name service is connected to the wrong network.',
  resolution_failed: 'The name service could not verify this site.',
  invalid_resolution: 'The name service returned an invalid result.',
  resolution_not_verified: 'The name proof could not be verified.',
  content_unavailable: 'The published files are unavailable.',
  content_digest_mismatch: 'A file does not match the published site.',
  invalid_manifest: 'The published list of files is invalid.',
  manifest_name_mismatch: 'The published files belong to another name.',
  site_path_not_found: 'This file is not part of the published site.',
  invalid_site_path: 'This file path is invalid.',
  path_too_long: 'This file path is too long.',
  method_not_allowed: 'This site only accepts GET and HEAD requests.',
  service_worker: 'Published sites cannot install service workers.',
};

export function nameProblem(name: string) {
  if (name.endsWith('.pax') && name.slice(0, -4).includes('.')) return 'subname';
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.pax$/.test(name)) return 'invalid_site_host';
  if (name.startsWith('xn--')) return 'idn_name';
  return null;
}

export function wantsPage(request: Request) {
  return /\btext\/html\b/i.test(request.headers.get('accept') ?? '');
}

export function refusalPage(code: keyof typeof answers, name: string, domain: string, retry: boolean) {
  const label = name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const action = retry
    ? '<a href="">Try again</a>'
    : `<a href="//${domain}/">Check another name</a>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Site unavailable | Paxeer Names</title>
<style>
body{margin:0;background:#f7f8fa;color:#0e1016;font:1rem/1.5 system-ui,sans-serif}
main{max-width:34rem;margin:12vh auto;padding:2rem}
strong{color:#2b4fda;overflow-wrap:anywhere}
h1{font-size:clamp(1.65rem,4vw,2.4rem);line-height:1.2;margin:1rem 0 2rem}
a{display:inline-block;background:#2b4fda;color:white;padding:.7rem 1.4rem;border-radius:.5rem;font-weight:600}
</style></head><body><main><strong>${label}</strong>
<h1>${answers[code]}</h1>${action}</main></body></html>`;
}
