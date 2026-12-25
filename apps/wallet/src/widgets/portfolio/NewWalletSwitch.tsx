'use client';

/**
 * The way over to the new Paxeer Wallet at /next/, mounted with the signed-in shell (phone and desktop).
 *
 * The pop-up: offered once a page, on Home, with the wallet unlocked and nothing else open (no sheet, no flow in
 * progress, no other dialog), never on a page opened by a link or a request, never to a choice already made or
 * postponed in the last seven days. "Switch to the new wallet" remembers the choice and opens /next/; "Not now"
 * (or closing it) keeps it away for seven days.
 *
 * The return: in a tab that the new app handed a flow to (from=next), once that flow has been shown and the wallet is
 * back on Home, the user goes back to /next/ when the new wallet is their choice and has opened on this device.
 */

import { useContext, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { ModalPanel } from '@/components/ui/primitives';
import { motionDurations } from '@/theme/motion';
import { useInterface } from '@/theme/interface';
import { useWallet } from '@/wallet/WalletProvider';
import { ShellCoreContext } from '@/widgets/shell/context';
import {
  NEW_WALLET_URL,
  newWalletChosen,
  postponeNewWallet,
  promptDue,
  sessionFlag,
  setSessionFlag,
  switchToNewWallet,
} from './newWalletChoice';

const TITLE = 'The new Paxeer Wallet is ready to try';
const BODY =
  'A new look for your wallet. Your accounts and funds are the same in both, and you can switch back at any time in Settings. A few actions still open in the current wallet while we finish them.';
const WIDE = 'It is built for phones first, so on a computer it opens in a phone-sized view for now.';

function otherDialogOpen(own: Element | null): boolean {
  return Array.from(document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')).some(
    (element) => !own || !own.contains(element)
  );
}

export function NewWalletSwitch() {
  const core = useContext(ShellCoreContext);
  const { status } = useWallet();
  const iface = useInterface();
  const [open, setOpen] = useState(false);
  const own = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLParagraphElement>(null);
  const sawFlow = useRef(false);

  const location = core?.location;
  const holds = core?.holds.length ?? 0;
  const unlocked = status === 'ready';
  const idleHome = Boolean(
    location &&
      location.tab === 'portfolio' &&
      location.stack.length <= 1 &&
      location.sheets.length === 0 &&
      !location.overlay &&
      holds === 0
  );

  // The pop-up: Home has been idle for a moment and nothing else is open.
  useEffect(() => {
    if (open || !unlocked || !idleHome) return;
    const timer = window.setInterval(() => {
      if (!promptDue() || otherDialogOpen(own.current)) return;
      setSessionFlag('prompted');
      setOpen(true);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [open, unlocked, idleHome]);

  // The dialog opens with its title focused (read first by assistive technology, no ring on the first button).
  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => title.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  // Anything else taking over the screen closes it without recording a choice.
  useEffect(() => {
    if (open && (!unlocked || !idleHome)) setOpen(false);
  }, [open, unlocked, idleHome]);

  // Back to the new wallet after a handed-off flow, once Home shows again.
  useEffect(() => {
    if (!unlocked || !sessionFlag('handoff') || sessionFlag('classic')) return;
    if (!idleHome) {
      sawFlow.current = true;
      return;
    }
    if (!sawFlow.current || !newWalletChosen()) return;
    const timer = window.setTimeout(() => {
      if (!otherDialogOpen(null)) window.location.assign(NEW_WALLET_URL);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [unlocked, idleHome]);

  const later = () => {
    postponeNewWallet();
    setOpen(false);
  };

  return (
    <AnimatePresence>
      {open && (
        <div ref={own} className="fixed inset-0 isolate z-[60] flex items-end justify-center">
          <motion.div
            key="new-wallet-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: motionDurations.normal }}
            className="absolute inset-0 z-0 bg-pax-scrim backdrop-blur-xs"
            onClick={later}
          />
          <ModalPanel
            onDismiss={later}
            aria-labelledby="new-wallet-prompt-title"
            data-switch-prompt=""
            className="relative z-10 w-full max-w-md bg-pax-card rounded-t-3xl overflow-y-auto"
          >
            {iface !== 'desktop' && (
              <div className="w-10 h-1 rounded-full bg-pax-control absolute top-2.5 left-1/2 -translate-x-1/2" />
            )}
            <div className="px-5 pt-7 pb-4 flex flex-col items-center gap-3 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/wallet/new-wallet-home.png"
                alt=""
                width={180}
                height={154}
                className="h-auto w-[180px] rounded-2xl shadow-[inset_0_0_0_1px_var(--color-border-subtle)]"
              />
              <p ref={title} tabIndex={-1} id="new-wallet-prompt-title" className="text-base font-bold outline-none">
                {TITLE}
              </p>
              <p className="text-sm leading-relaxed text-pax-secondary">{BODY}</p>
              {iface === 'desktop' && (
                <p className="text-sm leading-relaxed text-pax-secondary">{WIDE}</p>
              )}
            </div>
            <div className="px-5 flex flex-col gap-2">
              <button
                type="button"
                data-switch-prompt-accept=""
                onClick={switchToNewWallet}
                className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-pax-fill text-pax-on-fill font-semibold text-sm press-scale"
              >
                Switch to the new wallet
                <ArrowRight aria-hidden="true" className="w-4 h-4" />
              </button>
              <button
                type="button"
                data-switch-prompt-dismiss=""
                onClick={later}
                className="w-full py-3 rounded-2xl font-semibold text-sm text-pax-secondary press-scale"
              >
                Not now
              </button>
            </div>
          </ModalPanel>
        </div>
      )}
    </AnimatePresence>
  );
}
