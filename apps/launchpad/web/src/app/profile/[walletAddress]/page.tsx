import type { Metadata } from 'next';
import { gatewayUrl, pnlApiUrl } from '@/core/sdk-config';
import { shortAddress } from '@/utils/format';
import ProfileWalletModule from '@/page-modules/profile/wallet';
import { portfolioWatchScript } from '@/widgets/profile/portfolio-budget';
import { PRODUCT_NAME } from '@/core/brand';

interface Props { params: Promise<{ walletAddress: string }>; }

/** In descriptions only: the root layout's title template adds the brand to every title. */
const APP_NAME = PRODUCT_NAME;
const isWallet = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value);

async function publishedDisplayName(wallet: string): Promise<string | null> {
  try {
    // Public GET /v3/profiles/{wallet} through media/gateway (media/user is mTLS-only in production).
    const response = await fetch(gatewayUrl(`/v3/profiles/${wallet.toLowerCase()}`), { signal: AbortSignal.timeout(2500), next: { revalidate: 60 } });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    const profile = (body as { data?: { profile?: { displayName?: unknown } } })?.data?.profile;
    return typeof profile?.displayName === 'string' && profile.displayName.trim() ? profile.displayName.trim() : null;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { walletAddress } = await params;
  if (!isWallet(walletAddress)) return { title: 'Profile', robots: { index: false, follow: false } };
  const name = (await publishedDisplayName(walletAddress)) ?? shortAddress(walletAddress, 6, 4);
  return { title: name, description: `Public profile and trading activity of ${name} on ${APP_NAME}.` };
}

export default async function ProfilePage({ params }: Props) {
  const { walletAddress } = await params;
  // A fetch preload can be sent twice when the browser cannot reuse it for
  // a no-store request. Hand the actual anonymous GET to the first reader.
  const url = isWallet(walletAddress) ? pnlApiUrl(`/v3/wallets/${walletAddress.toLowerCase()}/portfolio?limit=50`) : null;
  return (
    <>
      {url && <script dangerouslySetInnerHTML={{ __html: `(${startPublicPortfolio.toString()})(${JSON.stringify(url).replace(/</g, '\\u003c')});${portfolioWatchScript(false)}` }} />}
      <ProfileWalletModule walletAddress={walletAddress} />
    </>
  );
}

declare global {
  interface Window {
    incipioPublicPortfolio?: { url: string; startedAt: number; controller: AbortController; response: Promise<Response | undefined> };
  }
}

// Serialized into the initial HTML. Client navigations use the normal query.
function startPublicPortfolio(url: string) {
  // When restoring a session the verified owner already starts a private
  // read. Let React choose the projection after the account verdict.
  if (window.incipioRecovery) return;
  const controller = new AbortController();
  const startedAt = performance.now();
  const response = fetch(url, { credentials: 'omit', cache: 'no-store', signal: controller.signal }).catch(() => undefined);
  window.incipioPublicPortfolio = { url, startedAt, controller, response };
  window.addEventListener('pagehide', () => {
    controller.abort();
    delete window.incipioPublicPortfolio;
  }, { once: true });
}
