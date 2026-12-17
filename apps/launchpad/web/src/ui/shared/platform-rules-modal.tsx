'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ModalDialog } from '@/core/app-foundation/modal-dialog';
import { COMPANY_NAME, PRODUCT_NAME } from '@/core/brand';

/** localStorage key recording that the visitor accepted the platform rules. */
export const RULES_AGREED_KEY = 'sidiora_rules_agreed_v1';
/** Window event fired once the visitor accepts; the cookie banner waits for it. */
export const RULES_AGREED_EVENT = 'sidiora:rules-agreed';

/** True once the visitor has accepted the platform rules on this device. */
export function rulesAgreed(): boolean {
  try {
    return Boolean(window.localStorage.getItem(RULES_AGREED_KEY));
  } catch {
    return false;
  }
}

/** The policy documents the dialog links to; the dialog never covers them. */
const DOCUMENTS_PATH = /^\/docs(?:\/|$)/;

/**
 * Policy link set as ordinary inline text, so the rule keeps the line height of the others. A
 * centred pseudo-element gives it a pointer and touch area of at least the touch-target minimum
 * without taking space in the line; nowrap keeps that area a single box.
 */
const POLICY_LINK_CLASS =
  "relative whitespace-nowrap text-accent underline hover:opacity-80 transition after:absolute after:left-1/2 after:top-1/2 after:h-full after:min-h-touch-target-min after:w-full after:min-w-touch-target-min after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']";

function PolicyLink({ href, children }: { href: string; children: React.ReactNode }) {
  // A new tab keeps the dialog's agreement state and leaves the document readable.
  return (
    <Link
      prefetch={false}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={POLICY_LINK_CLASS}
    >
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </Link>
  );
}

const TABBABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

const RULES: { text: React.ReactNode }[] = [
  {
    text: (
      <>
        User-generated tokens are <strong className="text-text">not endorsed</strong> by {COMPANY_NAME}.
        Always do your own research before buying, selling, or holding any Digital Asset.
      </>
    ),
  },
  {
    text: (
      <>
        Smart contracts carry inherent risk. You may experience{' '}
        <span className="text-danger">partial or total loss of funds</span>. Use only what you can
        afford to lose.
      </>
    ),
  },
  {
    text: (
      <>
        Market manipulation, pump-and-dump schemes, wash trading, and deceptive conduct are{' '}
        <strong className="text-text">strictly prohibited</strong>.
      </>
    ),
  },
  {
    text: (
      <>
        No harassment, hate speech, impersonation, or synthetic/AI-generated voice misuse in the
        Voice Chat Feature.
      </>
    ),
  },
  {
    text: (
      <>
        Access from sanctioned or prohibited jurisdictions (including Russia, Iran, North Korea,
        Cuba, and Syria) is not permitted.
      </>
    ),
  },
  {
    text: (
      <>
        By continuing, you confirm you have read and accept our{' '}
        <PolicyLink href="/docs/terms">Terms of Use</PolicyLink> and{' '}
        <PolicyLink href="/docs/privacy">Privacy Policy</PolicyLink>.
      </>
    ),
  },
];

// This script follows the closed dialog in the first HTML chunk. Use the
// native top layer so the document stays inert even before React is ready.
const showRules = `(() => {
  const dialog = document.currentScript.previousElementSibling;
  if (!dialog.showModal || ${DOCUMENTS_PATH}.test(location.pathname)) return;
  try { if (localStorage.getItem('${RULES_AGREED_KEY}')) return; } catch {}
  dialog.oncancel = event => event.preventDefault();
  dialog.querySelector('button').onclick = () => {
    try { localStorage.setItem('${RULES_AGREED_KEY}', String(Date.now())); } catch {}
    dialog.returnValue = 'accepted';
    dialog.close();
    window.dispatchEvent(new Event('${RULES_AGREED_EVENT}'));
  };
  dialog.showModal();
  dialog.querySelector('[data-autofocus]').focus();
})();`;

export default function PlatformRulesModal() {
  const [pending, setPending] = useState(false);
  const routerPath = usePathname();
  const [path, setPath] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const wasVisible = useRef(false);

  useEffect(() => {
    setPath(routerPath ?? window.location.pathname);
  }, [routerPath]);

  useEffect(() => {
    const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="platform-rules-title"]');
    if (dialog) {
      dialog.oncancel = null;
      dialog.querySelector('button')!.onclick = null;
    }
    if (dialog?.returnValue !== 'accepted' && !rulesAgreed()) setPending(true);
  }, []);

  // The policy documents stay readable, so the dialog waits until the visitor leaves them.
  const visible = pending && path !== null && !DOCUMENTS_PATH.test(path);

  useEffect(() => {
    if (visible) {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
      wasVisible.current = true;
      return;
    }
    if (!wasVisible.current) return;
    wasVisible.current = false;
    // Runs after the dialog's own cleanup: return focus to the page, not to <body>.
    const target =
      opener.current?.isConnected && !opener.current.closest('[inert]')
        ? opener.current
        : (document.getElementById('main-content') ?? document.querySelector<HTMLElement>('main'));
    opener.current = null;
    target?.focus({ preventScroll: true });
  }, [visible]);

  if (path !== null && !visible) return null;

  // Tab and Shift+Tab wrap inside the dialog in every engine, including from the heading.
  function containTab(event: React.KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab' || event.defaultPrevented) return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(TABBABLE)).filter(
      (item) => item.tabIndex >= 0 && !item.closest('[hidden], [inert]')
    );
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const atStart = active === first || !items.some((item) => item === active);
    if (event.shiftKey ? atStart : active === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  function handleAgree() {
    try {
      window.localStorage.setItem(RULES_AGREED_KEY, Date.now().toString());
    } catch {
      /* storage blocked: accept for this page view only */
    }
    setPending(false);
    window.dispatchEvent(new Event(RULES_AGREED_EVENT));
  }

  return (
    <>
    <ModalDialog
      inline
      open={visible}
      closeOnScrim={false}
      aria-labelledby="platform-rules-title"
      aria-describedby="platform-rules-summary"
      // Acceptance is required, so Escape must not dismiss it.
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
        }
        containTab(event);
      }}
      // Opaque backdrop: no page control shows around the dialog. On a phone it fills the viewport.
      className="max-w-notice-max flex-col overflow-hidden rounded-xl bg-surface-1 backdrop:bg-canvas max-md:m-0 max-md:h-dvh max-md:max-h-dvh max-md:w-full max-md:max-w-full max-md:rounded-none max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)]"
    >
      <div data-slot="dialog-body" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <header data-slot="dialog-banner" className="bg-surface-2 px-6 pb-7 pt-8 text-center">
          <p className="text-sm font-bold text-text-muted">
            Launch, earn, <span className="text-accent">enjoy</span>
          </p>
          <p className="mt-1 text-2xl font-bold leading-[var(--sl-leading-none)] tracking-tight text-text">
            {PRODUCT_NAME}
          </p>
        </header>

        <div className="px-6 pt-5">
          <div className="mb-5 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-accent-soft flex items-center justify-center flex-shrink-0">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                className="size-icon-md text-accent"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
            </div>
            <div>
              {/* Focus starts here, above the rules, so the body is not scrolled past the tagline.
                  Only script focuses it, so it draws no ring; the important outline overrides the
                  page-wide :focus-visible ring. */}
              <h2
                id="platform-rules-title"
                tabIndex={-1}
                data-autofocus=""
                className="font-semibold text-md text-text leading-tight outline-none!"
              >
                Platform rules
              </h2>
              <p id="platform-rules-summary" className="text-2xs text-text-faint mt-0.5">
                Please review before continuing
              </p>
            </div>
          </div>

          <ul className="pb-5 space-y-3">
            {RULES.map((rule, i) => (
              <li key={i} className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="mt-1.5 block size-1.5 shrink-0 rounded-full bg-accent"
                />
                <p className="min-w-0 text-xs text-text-muted leading-[var(--sl-leading-prose)]">
                  {rule.text}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <footer data-slot="dialog-footer" className="shrink-0 bg-surface-1 px-6 pb-5 pt-3">
        <button
          type="button"
          onClick={handleAgree}
          className="w-full rounded-xl bg-accent py-3 text-sm font-bold text-on-accent transition-colors hover:bg-accent-hover active:bg-accent-active"
        >
          I understand and agree
        </button>

        <p className="mt-3 text-center text-2xs text-text-faint">
          You'll only see this once. All policies are in the site footer
        </p>
      </footer>
    </ModalDialog>
    <script dangerouslySetInnerHTML={{ __html: showRules }} />
    </>
  );
}
