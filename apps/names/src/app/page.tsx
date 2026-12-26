import { NAMES_RESOLVER } from '@sidioralabs/paxeer-names';
import { shellDependencies } from './_pns/[label]/[[...path]]/route.ts';
import { answers, nameProblem } from '../lib/answers.ts';
import { serve } from '../lib/serve.ts';
import VerificationForm from '../components/verification-form.tsx';
import ThemeToggle from '../components/theme-toggle.tsx';

export const dynamic = 'force-dynamic';

export default async function StatusPage({
  searchParams,
}: {
  searchParams: Promise<{ name?: string | string[] }>;
}) {
  const query = await searchParams;
  const name = typeof query.name === 'string' ? query.name.trim().toLowerCase() : '';
  const domain = process.env.NAMES_SHELL_DOMAIN;
  let response: Response | undefined;
  let error = '';
  if (name) {
    const problem = nameProblem(name);
    if (problem) {
      error = answers[problem];
    } else {
      try {
        if (!domain || !/^[a-z0-9.-]+(?::[0-9]+)?$/i.test(domain)) throw new Error();
        response = await serve(
          new Request(`https://${name}.${domain}/`, { method: 'HEAD', signal: AbortSignal.timeout(14_000) }),
          shellDependencies()
        );
        if (!response.ok) {
          const { code, message }: { code: keyof typeof answers; message?: string } = await response.json();
          error = message || answers[code];
        }
      } catch {
        error = 'This site cannot check names right now.';
      }
    }
  }
  const verified =
    response?.ok === true &&
    response.headers.has('X-PNS-Manifest') &&
    response.headers.has('X-PNS-Height');
  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">Skip to verification</a>
      <header className="shell-header">
        <a className="brand" href="/" aria-label="Paxeer Names home">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M6 5.5h7.2a4.3 4.3 0 1 1 0 8.6H6M6 5.5v13M6 5.5l5.7 5.7" />
            </svg>
          </span>
          <span>Paxeer Names</span>
        </a>
        <ThemeToggle />
      </header>

      <main className="shell-main" id="main-content">
        <section className="hero" aria-labelledby="page-title">
          <p className="eyebrow">Published sites</p>
          <h1 id="page-title">Check a .pax name and open its site</h1>
          <p className="hero-copy">
            This site checks that the files match what the name’s owner published.
          </p>
        </section>

        <div className="surface-grid">
          <section className="card" aria-labelledby="verify-heading">
            <div className="card-heading">
              <h2 id="verify-heading">Site verification</h2>
              <p>Enter a name to see whether it has a published site.</p>
            </div>
            <VerificationForm>
              <div className="field">
                <label htmlFor="name">.pax name</label>
                <input
                  id="name"
                  name="name"
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  spellCheck={false}
                  placeholder="example.pax"
                  defaultValue={name}
                  aria-describedby={error ? 'name-hint name-error' : 'name-hint'}
                  aria-invalid={Boolean(nameProblem(name) && name)}
                  required
                />
                <span className="field-hint" id="name-hint">Use one label of 3–63 letters, digits or hyphens followed by .pax.</span>
                {error && <p className="status" data-state="error" id="name-error" role="status">{error}</p>}
              </div>
            </VerificationForm>

            {verified && domain && (
              <section className="result" aria-label="Verification result">
                <h2 className="result-title">{name}</h2>
                <p className="status" data-state="verified" role="status" aria-live="polite">
                  <svg
                    className="status-icon"
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                  <span>This site matches what {name} published.</span>
                </p>
                <a className="primary-action open-site" href={`//${name}.${domain}/`}>Open {name}</a>
                <dl className="facts">
                  <div className="fact">
                    <dt>Manifest digest</dt>
                    <dd data-monospace="true">{response?.headers.get('X-PNS-Manifest') ?? 'Unavailable'}</dd>
                  </div>
                  <div className="fact">
                    <dt>Proven height</dt>
                    <dd data-monospace="true">{response?.headers.get('X-PNS-Height') ?? 'Unavailable'}</dd>
                  </div>
                  <div className="fact">
                    <dt>Resolver address</dt>
                    <dd data-monospace="true">{process.env.NAMES_RESOLVER || NAMES_RESOLVER}</dd>
                  </div>
                </dl>
              </section>
            )}
          </section>

          <aside className="card" aria-labelledby="proof-heading">
            <div className="card-heading">
              <h2 id="proof-heading">What gets checked</h2>
              <p>Every response is tied to the published name and its proof.</p>
            </div>
            <ul className="principles">
              <li>The proof checks expiry, grace and each parent before accepting the site digest.</li>
              <li>The manifest belongs to the requested .pax name.</li>
              <li>Each file is fetched by digest and checked before it is served.</li>
            </ul>
          </aside>
        </div>
      </main>

      <footer className="shell-footer">
        <span>Content is served only after storage-proof verification.</span>
        <span>© Paxeer Names</span>
      </footer>
    </div>
  );
}
