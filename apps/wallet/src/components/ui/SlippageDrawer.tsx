'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ModalPanel } from './primitives';
import { motionDurations } from '@/theme/motion';
import { AlertTriangle, Settings2 } from 'lucide-react';
import { SvgIcon } from '@/components/ui/SvgIcon';
import {
  MIN_SWAP_SLIPPAGE_BPS,
  MAX_SWAP_SLIPPAGE_BPS,
  validateSlippageBps,
} from '@/lib/txValidation';

const PRESET_BPS = [25, 50, 100, 200];

function parseCustomSlippage(value: string): number | null {
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  return Math.round(Number(value) * 100);
}

interface SlippageDrawerProps {
  open: boolean;
  onClose: () => void;
  slippageBps: number;
  onChange: (bps: number) => void;
}

export function SlippageDrawer({ open, onClose, slippageBps, onChange }: SlippageDrawerProps) {
  const [customRaw, setCustomRaw] = useState<string | null>(null);

  // Sync custom field when drawer opens with a non-preset value
  useEffect(() => {
    if (open && !PRESET_BPS.includes(slippageBps)) {
      setCustomRaw((slippageBps / 100).toFixed(2).replace(/\.?0+$/, ''));
    } else if (open) {
      setCustomRaw(null);
    }
  }, [open, slippageBps]);

  const isCustom = !PRESET_BPS.includes(slippageBps);
  const customBps = customRaw === null ? slippageBps : parseCustomSlippage(customRaw);
  const inputError =
    customBps === null
      ? 'Enter a percentage with up to two decimal places.'
      : !Number.isInteger(customBps) ||
          customBps < MIN_SWAP_SLIPPAGE_BPS ||
          customBps > MAX_SWAP_SLIPPAGE_BPS
        ? `Slippage must be between ${MIN_SWAP_SLIPPAGE_BPS / 100}% and ${MAX_SWAP_SLIPPAGE_BPS / 100}%.`
        : null;

  const handleCustomChange = (value: string) => {
    setCustomRaw(value);
    const bps = parseCustomSlippage(value);
    if (bps !== null && bps >= MIN_SWAP_SLIPPAGE_BPS && bps <= MAX_SWAP_SLIPPAGE_BPS) {
      validateSlippageBps(bps);
      onChange(bps);
    }
  };

  const handlePreset = (bps: number) => {
    validateSlippageBps(bps);
    onChange(bps);
    setCustomRaw(null);
  };

  const riskLevel = slippageBps < 50 ? 'low' : slippageBps > 300 ? 'high' : 'normal';

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center">
          {/* Backdrop */}
          <motion.div
            key="slippage-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: motionDurations.normal }}
            className="absolute inset-0 bg-pax-scrim backdrop-blur-xs"
            onClick={onClose}
          />

          {/* Sheet */}
          <ModalPanel
            onDismiss={onClose}
            aria-label="Swap Settings"
            className="relative w-full max-w-md bg-pax-card rounded-t-3xl p-5 safe-area-pb"
          >
            {/* Header */}
            <div className="flex items-center justify-between mb-5 pt-2">
              <div className="flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-pax-secondary" />
                <h3 className="text-base font-bold">Swap Settings</h3>
              </div>
              <button
                aria-label="Close swap settings"
                onClick={onClose}
                className="p-1.5 rounded-full bg-pax-control press-scale"
              >
                <SvgIcon name="x" className="w-4 h-4" />
              </button>
            </div>

            {/* Slippage section */}
            <div className="wallet-space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">Slippage Tolerance</p>
                <span
                  className={`text-sm font-semibold ${
                    riskLevel === 'high'
                      ? 'text-pax-danger'
                      : riskLevel === 'low'
                        ? 'text-pax-warning'
                        : 'text-pax-action-text'
                  }`}
                >
                  {slippageBps / 100}%
                </span>
              </div>

              {/* Preset buttons */}
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,var(--space-16)),1fr))] gap-2">
                {PRESET_BPS.map((bps) => (
                  <button
                    key={bps}
                    onClick={() => handlePreset(bps)}
                    className={`py-2.5 rounded-xl text-xs font-semibold transition-all motion-reduce:transition-none press-scale ${
                      slippageBps === bps && !isCustom
                        ? 'bg-pax-action-muted text-pax-action-text'
                        : 'bg-pax-control text-pax-secondary hover:bg-pax-control'
                    }`}
                  >
                    {bps / 100}%
                  </button>
                ))}
              </div>

              {/* Custom input */}
              <div className="relative">
                <input
                  type="text"
                  inputMode="decimal"
                  value={customRaw ?? ''}
                  onChange={(e) => handleCustomChange(e.target.value)}
                  aria-label="Custom slippage percentage"
                  aria-invalid={inputError !== null}
                  aria-describedby={inputError ? 'slippage-input-error' : undefined}
                  placeholder="Custom %"
                  className={`w-full px-3 py-2.5 rounded-xl bg-pax-control  text-sm outline-hidden transition-colors motion-reduce:transition-none placeholder:text-pax-tertiary ${
                    isCustom ? ' text-pax-primary' : ' text-pax-secondary '
                  }`}
                />
                {customRaw && (
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-pax-secondary">
                    %
                  </span>
                )}
              </div>
              {inputError && (
                <p id="slippage-input-error" role="alert" className="text-xs text-pax-danger">
                  {inputError}
                </p>
              )}

              {/* Warnings */}
              {riskLevel === 'high' && (
                <div className="flex items-start gap-2 rounded-xl bg-pax-danger-container   px-3 py-2.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-pax-danger mt-0.5 shrink-0" />
                  <p className="text-size-11 text-pax-danger leading-relaxed">
                    High slippage ({slippageBps / 100}%) may result in unfavorable swap rates or
                    front-running.
                  </p>
                </div>
              )}
              {riskLevel === 'low' && (
                <div className="flex items-start gap-2 rounded-xl bg-pax-warning-container   px-3 py-2.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-pax-warning mt-0.5 shrink-0" />
                  <p className="text-size-11 text-pax-warning leading-relaxed">
                    Very low slippage may cause your transaction to fail if the price moves
                    slightly.
                  </p>
                </div>
              )}
            </div>

            <button
              onClick={onClose}
              disabled={inputError !== null}
              className="w-full mt-5 py-3.5 rounded-2xl bg-pax-fill text-pax-on-fill font-semibold text-sm press-scale disabled:opacity-40"
            >
              Done
            </button>
          </ModalPanel>
        </div>
      )}
    </AnimatePresence>
  );
}
