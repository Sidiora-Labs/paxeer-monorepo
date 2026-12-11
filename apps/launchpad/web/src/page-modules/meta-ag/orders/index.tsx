'use client';

import Link from 'next/link';

/**
 * Orders have no provider yet, so the order form and the open orders list would each repeat the
 * page notice. The page states it once and links to the terminal.
 */
export default function MetaAgOrdersPage() {
  return (
    <div className="mx-auto min-h-[calc(100dvh-var(--sl-space-8)*2)] max-w-[calc(var(--sl-space)*275)] px-4 pb-20 pt-6">
      <div className="mb-5">
        <div className="flex items-baseline gap-3">
          <h1 className="text-lg font-bold text-text">Orders</h1>
        </div>
        <p className="text-xs text-text-faint mt-1">
          Limit and stop orders are not available yet.
        </p>
        <Link
          prefetch={false}
          href="/terminal"
          className="inline-flex min-h-touch-target-min items-center text-sm text-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
        >
          Open the terminal to trade
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[var(--sl-modal-width-sm)_minmax(0,1fr)]">
        <div>
          <KeeperHealthHint />
        </div>
      </div>
    </div>
  );
}

function KeeperHealthHint() {
  return (
    <div className="mt-3 px-3 py-2.5 rounded-md bg-surface-1 text-2xs text-text-faint space-y-1">
      <div className="font-semibold uppercase tracking-wider text-text mb-1">How it works</div>
      <p>
        When orders become available, funds will stay locked until the order
        trades, expires or is cancelled. A trigger does not guarantee execution.
      </p>
      <div className="pt-1.5 mt-1.5 flex justify-between">
        <span>Order bot</span>
        <span className="font-mono tabular-nums text-right text-text">Not available yet</span>
      </div>
      <div className="flex justify-between">
        <span>Orders contract</span>
        <span className="font-mono tabular-nums text-right text-text">Not available yet</span>
      </div>
    </div>
  );
}
