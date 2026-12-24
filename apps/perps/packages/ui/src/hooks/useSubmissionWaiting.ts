import { useEffect, useState } from "react";

const WALLET_REQUESTED_EVENT = "paxeer-network:wallet-requested";
const SLOW_AFTER_MS = 4_000;

/** Shared preflight and wallet-prompt waiting state for submission buttons. */
export function useSubmissionWaiting(active: boolean) {
  const [slow, setSlow] = useState(false);
  const [walletRequested, setWalletRequested] = useState(false);

  useEffect(() => {
    if (!active) {
      setSlow(false);
      setWalletRequested(false);
      return;
    }
    const onWalletRequested = () => setWalletRequested(true);
    window.addEventListener(WALLET_REQUESTED_EVENT, onWalletRequested);
    const timer = window.setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(WALLET_REQUESTED_EVENT, onWalletRequested);
    };
  }, [active]);

  return { slow, walletRequested };
}
