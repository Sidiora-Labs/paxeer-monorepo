import type { Metadata } from 'next';
import { FOCUS, TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { WALLET_VERSION_LABEL } from '@/lib/version';
import { DesktopFooter } from '@/components/nav/DesktopFooter';
import { DesktopHeader } from '@/components/nav/DesktopHeader';
import { PrivacyBackLink, PrivacyHeader } from './PrivacyHeader';

export const metadata: Metadata = {
  title: 'Privacy Policy — Paxport',
  description: 'Privacy policy for the Paxport installable web wallet.',
};

/** Body copy: sections 32 apart, paragraphs body 17 in the secondary text colour, 12 apart; desktop text measure 576. */
const BODY =
  'text-body text-pax-secondary desktop:max-w-measure [&_p+p]:mt-3 [&_p+ul]:mt-3 [&_div+p]:mt-3 [&_strong]:font-semibold [&_strong]:text-pax-primary [&>section]:mt-8';
const H2 = 'mb-3 text-title font-semibold text-pax-strong desktop:text-size-20';
const H3 = 'mb-2 mt-4 text-body font-semibold text-pax-primary';
/** Lists: a 6 bullet in the tertiary text colour at inset 4, text at inset 20, items 8 apart. */
const LIST =
  "flex flex-col gap-2 leading-[22px] [&>li]:relative [&>li]:pl-5 [&>li]:before:absolute [&>li]:before:left-1 [&>li]:before:top-2 [&>li]:before:size-1.5 [&>li]:before:rounded-full [&>li]:before:bg-[var(--color-text-tertiary)] [&>li]:before:content-['']";
/** Section 5: one grouped card per service; each cell a value row of 48 (label, then the value). */
const CARDS =
  'flex flex-col gap-3 [&>tr]:flex [&>tr]:flex-col [&>tr]:gap-px [&>tr]:overflow-hidden [&>tr]:rounded-card [&>tr]:bg-pax-separator';
const CELL = cn(
  'block min-h-12 bg-pax-card px-4 py-[13px] text-right text-pax-primary desktop:bg-pax-container [&_code]:break-all',
  'before:float-left before:mr-3 before:w-24 before:text-left before:font-normal before:text-pax-secondary before:content-[attr(data-label)]',
  TYPE.rowSubStrong
);
const MAIL_LINK = cn('inline-flex rounded-6 py-[13px] -my-[13px] text-pax-accent no-underline active:opacity-60', FOCUS);

export default function PrivacyPage() {
  return (
    <main
      data-view="privacy"
      className="mx-auto min-h-dvh w-full max-w-column bg-pax-surface text-pax-primary desktop:flex desktop:max-w-none desktop:flex-col desktop:bg-pax-page"
    >
      <div className="hidden desktop:block">
        <DesktopHeader variant="brand-only" />
      </div>
      <PrivacyHeader />
      <div className="px-4 pb-[calc(var(--safe-area-bottom)+2rem)] pt-[calc(var(--safe-area-top)+var(--size-header)+0.5rem)] desktop:mx-auto desktop:w-full desktop:max-w-prose desktop:flex-1 desktop:pb-12 desktop:pt-8">
        <PrivacyBackLink />
        <h1 className="text-large-title font-bold text-pax-strong desktop:mt-6 desktop:text-size-24 desktop:font-semibold">
          Privacy policy
        </h1>
        <p className="mt-2 text-footnote text-pax-tertiary">Last updated: November 1, 2026</p>

        <div className={BODY}>
          <section>
            <h2 className={H2}>1. Introduction</h2>
            <p>
              Paxport (&quot;we&quot; or &quot;our&quot;) is an installable web wallet for Paxeer
              Network. The app uses the wallet SDK to hold an embedded wallet or connect an injected
              wallet supplied by your chosen wallet provider. This privacy policy explains what data
              the web wallet stores and sends when you use its features.
            </p>
          </section>

          <section>
            <h2 className={H2}>2. Data we collect</h2>
            <p>
              The data handled depends on your wallet provider and the features you use, including
              sign-in, blockchain access, push notifications, and assistant chat.
            </p>
            <h3 className={H3}>
              2.1 Data stored locally on your device
            </h3>
            <ul className={LIST}>
              <li>
                <strong>Embedded wallet vault</strong> — For the self-custody embedded wallet,
                encrypted private keys and recovery material are held in the browser wallet vault in
                IndexedDB. An injected wallet manages its own keys and storage through its provider.
              </li>
              <li>
                <strong>Account addresses</strong> — Your public wallet addresses are stored locally
                to display balances and transaction history.
              </li>
              <li>
                <strong>Contacts</strong> — Saved wallet addresses you choose to label for
                convenience.
              </li>
              <li>
                <strong>Connected sites</strong> — A list of website origins you have approved for
                wallet connection.
              </li>
              <li>
                <strong>Session and preferences</strong> — Wallet session state, display
                preferences, and notification preferences support the web wallet across browser
                sessions. Sign-in session state is managed by the authentication adapter.
              </li>
            </ul>

            <h3 className={H3}>
              2.2 Data transmitted to external services
            </h3>
            <ul className={LIST}>
              <li>
                <strong>Sign-in</strong> — Sign-in goes through Supabase. Supabase processes the
                authentication information you submit and manages your sign-in session.
              </li>
              <li>
                <strong>Wallet connection</strong> — The wallet SDK uses an embedded wallet or
                connects an injected wallet. The selected provider handles account access and
                signing requests you authorize.
              </li>
              <li>
                <strong>Blockchain RPC requests</strong> — To read balances and send transactions,
                the web wallet sends your public wallet address and signed transactions to the
                configured Paxeer Network chain RPC at its root endpoint. If you select a custom RPC
                or another network in wallet settings, that endpoint receives those requests.
              </li>
              <li>
                <strong>Portfolio and price data</strong> — Your public wallet address is sent to
                the wallet server through a same-origin proxy to fetch token balances, transaction
                history, and price data. The server forwards these queries to the configured Paxeer
                indexer service (default: <code>api.paxscan.io</code>).
              </li>
              <li>
                <strong>Block explorer queries</strong> — Your public address and transaction hashes
                may be sent to the configured explorer (default: <code>paxscan.io</code>) when you
                open explorer links. In-app explorer data is read through the wallet server&apos;s
                same-origin proxy, which forwards queries to the configured Paxeer indexer service
                (default: <code>api.paxscan.io</code>) using the Blockscout API.
              </li>
              <li>
                <strong>Push subscription</strong> — If you enable push notifications, the wallet
                server stores a push subscription record containing your wallet address, push
                endpoint, subscription keys, timestamps, and optional browser user-agent information
                and notification tags. This record persists on the server so notifications can be
                delivered.
              </li>
              <li>
                <strong>Assistant chat</strong> — When you use the assistant, your chat messages are
                sent through the wallet server to OpenAI at <code>api.openai.com</code>. The server
                also sends whether a wallet is connected; it does not automatically forward your
                wallet address or balances to OpenAI. Information you include in messages is part of
                the content sent.
              </li>
            </ul>

            <h3 className={H3}>
              2.3 Keep your wallet secrets private
            </h3>
            <ul className={LIST}>
              <li>
                Do not include private keys, recovery phrases, or your PIN in assistant messages or
                support requests.
              </li>
              <li>
                Sign-in, wallet providers, push notifications, and assistant chat involve the
                additional data flows described above, alongside blockchain RPC, indexer, and
                explorer requests.
              </li>
            </ul>
          </section>

          <section>
            <h2 className={H2}>3. How your data is used</h2>
            <ul className={LIST}>
              <li>
                Encrypted wallet data is used solely to derive signing keys when you authorize a
                transaction.
              </li>
              <li>
                Public addresses are used to query the blockchain for balances and transaction
                history.
              </li>
              <li>
                Connected site origins are used to determine which websites may request wallet
                actions.
              </li>
              <li>Session state supports sign-in and wallet locking.</li>
              <li>
                Push subscription records associate a notification destination with your wallet
                address.
              </li>
              <li>Assistant messages are processed by OpenAI to generate chat responses.</li>
            </ul>
          </section>

          <section>
            <h2 className={H2}>
              4. Data storage and security
            </h2>
            <ul className={LIST}>
              <li>
                The self-custody embedded wallet encrypts its vault with AES-256 and derives
                encryption keys from your PIN using PBKDF2 with a unique salt, attempt throttling,
                and optional device-bound biometric protection.
              </li>
              <li>
                The web wallet uses browser storage, including IndexedDB for the self-custody vault
                and local storage for application preferences and records. Browser storage is scoped
                to the app&apos;s origin.
              </li>
              <li>
                The wallet server persists push subscription records, including the wallet address,
                on server storage. Clearing browser data does not delete those server records.
              </li>
              <li>
                Supabase manages sign-in data, and assistant chat content is processed by OpenAI.
                These services have their own data handling policies.
              </li>
              <li>
                The web app&apos;s Content Security Policy restricts script execution and network
                connections to configured sources.
              </li>
            </ul>
          </section>

          <section>
            <h2 className={H2}>5. Third-party services</h2>
            <p>
              The installable web wallet communicates with network services and external providers.
              Supabase handles sign-in, the wallet SDK accesses the embedded wallet or your chosen
              injected wallet provider, the wallet server stores push subscription records with your
              wallet address, and OpenAI processes assistant chat messages.
            </p>
            <div className="mt-4" role="region" aria-label="Third-party services">
              <table className="block w-full">
                <thead className="sr-only">
                  <tr>
                    <th scope="col">
                      Service
                    </th>
                    <th scope="col">
                      Purpose
                    </th>
                    <th scope="col">
                      Data Sent
                    </th>
                  </tr>
                </thead>
                <tbody className={CARDS}>
                  <tr>
                    <td data-label="Service" className={CELL}>Supabase</td>
                    <td data-label="Purpose" className={CELL}>Sign-in and authentication sessions</td>
                    <td data-label="Data sent" className={CELL}>
                      Authentication information you submit and session data
                    </td>
                  </tr>
                  <tr>
                    <td data-label="Service" className={CELL}>Wallet SDK and selected wallet provider</td>
                    <td data-label="Purpose" className={CELL}>Embedded or injected wallet access</td>
                    <td data-label="Data sent" className={CELL}>Account access and authorized signing requests</td>
                  </tr>
                  <tr>
                    <td data-label="Service" className={CELL}>Wallet push server</td>
                    <td data-label="Purpose" className={CELL}>
                      Push subscription storage and notification delivery
                    </td>
                    <td data-label="Data sent" className={CELL}>
                      Wallet address, push endpoint, subscription keys, timestamps, optional user
                      agent and tags
                    </td>
                  </tr>
                  <tr>
                    <td data-label="Service" className={CELL}>
                      OpenAI (<code>api.openai.com</code>)
                    </td>
                    <td data-label="Purpose" className={CELL}>Assistant chat responses</td>
                    <td data-label="Data sent" className={CELL}>Chat messages and whether a wallet is connected</td>
                  </tr>
                  <tr>
                    <td data-label="Service" className={CELL}>
                      Configured chain RPC or selected network endpoint
                    </td>
                    <td data-label="Purpose" className={CELL}>Blockchain RPC</td>
                    <td data-label="Data sent" className={CELL}>Public address, signed transactions</td>
                  </tr>
                  <tr>
                    <td data-label="Service" className={CELL}>
                      Configured explorer (default: <code>paxscan.io</code>)
                    </td>
                    <td data-label="Purpose" className={CELL}>Explorer links</td>
                    <td data-label="Data sent" className={CELL}>Public address, transaction hashes</td>
                  </tr>
                  <tr>
                    <td data-label="Service" className={CELL}>
                      Wallet server and configured Paxeer indexer (default:{' '}
                      <code>api.paxscan.io</code>)
                    </td>
                    <td data-label="Purpose" className={CELL}>
                      Portfolio, price and in-app explorer data via the same-origin Blockscout proxy
                    </td>
                    <td data-label="Data sent" className={CELL}>
                      Public address, token addresses, transaction hashes
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              Data sent to external providers is subject to their privacy policies. Review your
              selected wallet provider&apos;s policy for its handling of accounts and signing
              requests.
            </p>
          </section>

          <section>
            <h2 className={H2}>
              6. Installation and browser permissions
            </h2>
            <ul className={LIST}>
              <li>
                <strong>Installation</strong> — Paxport can be installed as a progressive web app
                (PWA). It uses browser storage and a service worker for its web app features.
              </li>
              <li>
                <strong>Notifications</strong> — Push notifications require your browser&apos;s
                permission and create the server-side push subscription described above. You can
                revoke notification permission in your browser settings.
              </li>
              <li>
                <strong>Wallet connection</strong> — Connecting an injected wallet requests account
                access from your selected provider. That provider presents its own connection and
                signing approvals.
              </li>
            </ul>
          </section>

          <section>
            <h2 className={H2}>7. Your rights</h2>
            <ul className={LIST}>
              <li>
                <strong>Wallet control</strong> — Self-custody wallet secrets are managed in the
                embedded wallet vault or by your injected wallet provider.
              </li>
              <li>
                <strong>Local data</strong> — Clearing the app&apos;s site data removes local
                browser records. Back up your self-custody recovery material before deleting the
                vault.
              </li>
              <li>
                <strong>Connection management</strong> — You can revoke connected site access and
                manage injected wallet permissions through your wallet provider.
              </li>
              <li>
                <strong>Server data</strong> — Deleting local data does not delete Supabase sign-in
                data or server-side push subscription records. Contact us about access or deletion
                requests for data held by the wallet service.
              </li>
            </ul>
          </section>

          <section>
            <h2 className={H2}>
              8. Children&apos;s privacy
            </h2>
            <p>
              The web wallet is not directed at children under the age of 13. We do not knowingly
              collect personal information from children.
            </p>
          </section>

          <section>
            <h2 className={H2}>9. Changes to this policy</h2>
            <p>
              We may update this privacy policy from time to time. Changes will be reflected by
              updating the &quot;Last updated&quot; date at the top of this page. Continued use of
              the web wallet after changes constitutes acceptance of the updated policy.
            </p>
          </section>

          <section>
            <h2 className={H2}>10. Contact</h2>
            <p>
              If you have questions about this privacy policy or the web wallet&apos;s data
              practices, contact us at{' '}
              <a href="mailto:privacy@paxeer.app" className={MAIL_LINK}>
                privacy@paxeer.app
              </a>
              .
            </p>
          </section>
        </div>

        <div className="mt-8 text-center">
          <p className="text-footnote text-pax-tertiary">Paxeer Wallet {WALLET_VERSION_LABEL} — Paxeer Network</p>
        </div>
      </div>
      <div className="hidden desktop:block">
        <DesktopFooter variant="privacy-only" />
      </div>
    </main>
  );
}
