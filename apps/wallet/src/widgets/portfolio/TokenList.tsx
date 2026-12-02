'use client';

/**
 * Wallet tab token list (phone): one row group, PAX first, then the visible holdings in API
 * order. Rows of 56 with a 40 icon; value and unit price at the end in tabular figures.
 * Tap opens the token page; a 500 ms press (or the context menu) opens the row actions.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ActionSheet } from '@/components/ui/primitives';
import { PortfolioTokenLogo } from './PortfolioTokenLogo';
import { COPY_FEEDBACK_MS } from '@/theme/motion';
import { maskFigure } from '@/components/ui/kit-styles';
import { SvgIcon } from '@/components/ui/SvgIcon';
import { cn } from '@/lib/cn';
import type { PortfolioHolding } from './holdingTypes';
import { buildTokenRows, type TokenRowModel } from './tokenRows';
import { Figure } from '@/widgets/tokenDetail/Figure';
import { cellFigure } from './figures';

/** Longest balance text of a row's sub line before it is compacted. */
const SUB_LINE_FIGURE = 10;
import { afterSheetClose, useViewOverlay, useWalletToast } from './shellBridge';
import { usePortfolioWords } from './words';

const LONG_PRESS_MS = 500;
const ROW_MENU_OVERLAY = 'portfolio-token-actions';

export interface TokenListProps {
  /** Account address; the PAX row copies it. */
  address?: string;
  /** PAX amount text (already formatted). */
  nativeBalance: string;
  nativeValueUsd: number | null;
  paxPrice: number | null;
  nativePriceLoading?: boolean;
  /** The holdings left after the filters, in API order. */
  holdings: readonly PortfolioHolding[];
  masked?: boolean;
  onTokenDetail?: (tokenId: string, symbol?: string) => void;
  onHideToken?: (address: string) => void;
  className?: string;
}

type RowModel = TokenRowModel;

function useLongPress(onLongPress: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);
  return {
    fired,
    handlers: {
      onPointerDown: (event: ReactPointerEvent) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        fired.current = false;
        cancel();
        timer.current = setTimeout(() => {
          timer.current = null;
          fired.current = true;
          onLongPress();
        }, LONG_PRESS_MS);
      },
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      onContextMenu: (event: ReactMouseEvent) => {
        event.preventDefault();
        cancel();
        fired.current = true;
        onLongPress();
      },
    },
  };
}

function Row({
  row,
  masked,
  first,
  onOpen,
  onMenu,
}: {
  row: RowModel;
  masked: boolean;
  first: boolean;
  onOpen: (row: RowModel) => void;
  onMenu: (row: RowModel) => void;
}) {
  const press = useLongPress(() => onMenu(row));
  return (
    <li
      data-token-id={row.id}
      {...press.handlers}
      className="select-none [-webkit-touch-callout:none]"
    >
      <button
        type="button"
        onClick={() => {
          if (press.fired.current) {
            press.fired.current = false;
            return;
          }
          onOpen(row);
        }}
        className={cn(
          'flex min-h-row w-full items-center gap-3 ps-4 text-start outline-none',
          'transition-colors duration-fast active:bg-pax-state-pressed focus-visible:shadow-focus-inset'
        )}
      >
        <PortfolioTokenLogo symbol={row.symbol} token={row.token} size={40} />
        <span
          className={cn(
            // At large text the value column wraps under the name instead of cutting either.
            'flex min-w-0 flex-1 flex-wrap content-center items-center gap-x-3 self-stretch py-2 pe-4',
            !first && 'shadow-[inset_0_1px_0_var(--color-border-separator)]'
          )}
        >
          <span className="min-w-0 flex-1 basis-amount-cell">
            <span className="block break-words text-body font-medium text-pax-primary">
              {row.name}
            </span>
            {/* The kit's stepped fit: the balance steps down, then compacts (K, M, B, T or an exponent), never "…". */}
            {row.amountNumber === null ? (
              <span className="block break-words text-footnote text-pax-secondary">
                {row.amount}
              </span>
            ) : (
              <Figure
                as="span"
                role="row-amount"
                text={`${masked ? maskFigure('row') : cellFigure(row.amount, row.amountNumber, '', SUB_LINE_FIGURE)} ${row.symbol}`}
                // Only the symbol at the end may give way ("…"); the balance before it is compacted first.
                className="text-footnote tabular-nums text-pax-secondary"
              />
            )}
          </span>
          <span className="ms-auto min-w-0 max-w-[50%] flex-1 basis-amount-cell text-end tabular-nums">
            {row.valueLoading ? (
              <span
                data-region-state="loading"
                aria-hidden="true"
                className="ms-auto block h-5 w-16 animate-pulse rounded-full bg-pax-container-high"
              />
            ) : (
              <Figure
                as="span"
                role="row-value"
                text={
                  masked
                    ? maskFigure('row')
                    : row.value
                      ? cellFigure(row.value, row.valueUsd, row.value.replace(/[\d.,\s].*$/, ''))
                      : '—'
                }
                className={cn(
                  'text-body font-medium',
                  row.value || masked ? 'text-pax-primary' : 'text-pax-tertiary'
                )}
              />
            )}
            <Figure
              as="span"
              role="row-price"
              text={masked ? '' : (row.unitPrice ?? '—')}
              className="text-footnote text-pax-secondary"
            />
          </span>
        </span>
      </button>
    </li>
  );
}

export function TokenList({
  address,
  nativeBalance,
  nativeValueUsd,
  paxPrice,
  nativePriceLoading,
  holdings,
  masked = false,
  onTokenDetail,
  onHideToken,
  className,
}: TokenListProps) {
  const toast = useWalletToast();
  const w = usePortfolioWords();
  const menu = useViewOverlay(ROW_MENU_OVERLAY);
  const [copied, setCopied] = useState(false);
  const [copySequence, setCopySequence] = useState(0);
  const keepMenuOpen = useRef(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [copied, copySequence]);
  const [menuRow, setMenuRow] = useState<RowModel | null>(null);

  const rows = buildTokenRows({
    address,
    nativeBalance,
    nativeValueUsd,
    paxPrice,
    nativePriceLoading,
    holdings,
    amountUnavailable: w.amountUnavailable,
  });

  const open = (row: RowModel) => onTokenDetail?.(row.id, row.symbol);
  const openMenu = (row: RowModel) => {
    setMenuRow(row);
    setCopied(false);
    navigator.vibrate?.(8);
    menu.open();
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setCopySequence((value) => value + 1);
    } catch {
      toast({ title: w.copyFailed, variant: 'destructive' });
    }
  };

  const actions = menuRow
    ? [
        {
          label: w.viewDetails,
          icon: <SvgIcon name="chart" className="size-5" />,
          onSelect: () => {
            const row = menuRow;
            afterSheetClose(() => open(row));
          },
        },
        {
          label: menuRow.id === 'pax' ? w.copyAddress : w.copyContract,
          icon: <SvgIcon name={copied ? 'check' : 'copy'} className="size-5" />,
          onSelect: () => {
            keepMenuOpen.current = true;
            void copy(menuRow.copyText);
          },
        },
        ...(menuRow.id !== 'pax'
          ? [
              {
                label: w.hideToken,
                icon: <SvgIcon name="minus" className="size-5" />,
                onSelect: () => onHideToken?.(menuRow.id),
              },
            ]
          : []),
      ]
    : [];

  return (
    <section aria-label={w.tokens} className={cn('px-4', className)}>
      <ul className="overflow-hidden rounded-card bg-pax-card">
        {rows.map((row, index) => (
          <Row
            key={row.id || row.name}
            row={row}
            masked={masked}
            first={index === 0}
            onOpen={open}
            onMenu={openMenu}
          />
        ))}
      </ul>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? w.copied : ''}
      </span>
      <ActionSheet
        open={menu.isOpen && menuRow !== null}
        onClose={() =>
          queueMicrotask(() => {
            if (keepMenuOpen.current) keepMenuOpen.current = false;
            else menu.close();
          })
        }
        title={menuRow?.name ?? w.tokenFallback}
        actions={actions}
      />
    </section>
  );
}
