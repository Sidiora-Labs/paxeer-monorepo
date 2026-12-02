/**
 * The welcome pages' illustrations (artwork slot `onboarding-art`, W − 32 x 240, decorative).
 * Drawn inline in the wallet's own colour roles so that they need no file and follow the theme.
 * The slot may be filled with image assets later; the box and `data-slot` stay.
 */

const ACCENT = 'var(--color-action-primary)';
const ACCENT_SOFT = 'var(--color-action-primary-muted)';
const CARD = 'var(--color-surface-card)';
const CONTROL = 'var(--color-surface-control)';
const INK = 'var(--color-text-strong)';
const MUTED = 'var(--color-text-tertiary)';

function WalletCards() {
  return (
    <>
      <circle cx="160" cy="120" r="104" fill={ACCENT_SOFT} />
      <rect x="78" y="58" width="164" height="104" rx="16" fill={CONTROL} transform="rotate(-8 160 110)" />
      <rect x="70" y="78" width="180" height="112" rx="18" fill={CARD} />
      <rect x="70" y="78" width="180" height="112" rx="18" fill="none" stroke={ACCENT} strokeOpacity="0.35" />
      <circle cx="104" cy="112" r="16" fill={ACCENT} />
      <path d="M97 112h14M104 105v14" stroke="var(--color-action-on-primary)" strokeWidth="3" strokeLinecap="round" />
      <rect x="132" y="104" width="84" height="8" rx="4" fill={INK} fillOpacity="0.85" />
      <rect x="132" y="118" width="56" height="6" rx="3" fill={MUTED} />
      <rect x="90" y="156" width="40" height="10" rx="5" fill={ACCENT} fillOpacity="0.6" />
      <rect x="138" y="156" width="40" height="10" rx="5" fill={CONTROL} />
      <rect x="186" y="156" width="40" height="10" rx="5" fill={CONTROL} />
    </>
  );
}

function SignInBadge() {
  return (
    <>
      <circle cx="160" cy="120" r="104" fill={ACCENT_SOFT} />
      <rect x="92" y="52" width="136" height="136" rx="28" fill={CARD} />
      <circle cx="160" cy="104" r="22" fill={CONTROL} />
      <circle cx="160" cy="98" r="9" fill={INK} fillOpacity="0.85" />
      <path d="M144 118c4-8 28-8 32 0" stroke={INK} strokeOpacity="0.85" strokeWidth="6" strokeLinecap="round" fill="none" />
      <rect x="116" y="140" width="88" height="10" rx="5" fill={MUTED} />
      <rect x="128" y="158" width="64" height="8" rx="4" fill={CONTROL} />
      <circle cx="216" cy="64" r="20" fill={ACCENT} />
      <path d="M207 64l6 6 12-12" stroke="var(--color-action-on-primary)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>
  );
}

function OwnKeys() {
  return (
    <>
      <circle cx="160" cy="120" r="104" fill={ACCENT_SOFT} />
      <path d="M160 40l64 24v48c0 40-28 68-64 84-36-16-64-44-64-84V64z" fill={CARD} />
      <path d="M160 40l64 24v48c0 40-28 68-64 84-36-16-64-44-64-84V64z" fill="none" stroke={ACCENT} strokeOpacity="0.35" />
      <circle cx="146" cy="112" r="18" fill="none" stroke={ACCENT} strokeWidth="8" />
      <path d="M162 120l34 0M184 120v14M196 120v10" stroke={ACCENT} strokeWidth="8" strokeLinecap="round" />
      <rect x="128" y="160" width="64" height="8" rx="4" fill={MUTED} />
    </>
  );
}

const ART = [WalletCards, SignInBadge, OwnKeys] as const;

export function OnboardingArt({ index }: { index: 0 | 1 | 2 }) {
  const Art = ART[index];
  return (
    <svg
      data-slot="onboarding-art"
      viewBox="0 0 320 240"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      focusable="false"
      className="block h-full max-h-60 w-full"
    >
      <Art />
    </svg>
  );
}
