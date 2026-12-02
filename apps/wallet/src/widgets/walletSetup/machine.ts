import type { SetupFlow } from './types';

/** The steps of a setup flow, in order. */
export type StepId = 'phrase' | 'confirm' | 'entry' | 'pin' | 'passkey' | 'done';

export interface MachineState {
  readonly flow: SetupFlow;
  readonly steps: readonly StepId[];
  readonly index: number;
  /** The wallet is written; from here nothing can be undone by going back. */
  readonly written: boolean;
  /** The discard prompt is open. */
  readonly prompt: 'discard' | null;
  /** The flow has ended: `cancel` hands back to the host's cancel, `done` to its done. */
  readonly exit: 'cancel' | 'done' | null;
}

export type MachineEvent =
  | { readonly type: 'forward' }
  | { readonly type: 'back'; readonly dirty: boolean }
  | { readonly type: 'cancel'; readonly dirty: boolean }
  | { readonly type: 'discard' }
  | { readonly type: 'keep' }
  | { readonly type: 'written' }
  | { readonly type: 'open-existing' }
  | { readonly type: 'restart-create' };

/** The steps of `flow`; the passkey step is dropped where passkeys are not supported. */
export function stepsFor(flow: SetupFlow, options: { passkey: boolean }): StepId[] {
  const head: StepId[] = flow === 'create' ? ['phrase', 'confirm'] : ['entry'];
  return [...head, 'pin', ...(options.passkey ? (['passkey'] as const) : []), 'done'];
}

export function startMachine(flow: SetupFlow, options: { passkey: boolean }): MachineState {
  return {
    flow,
    steps: stepsFor(flow, options),
    index: 0,
    written: false,
    prompt: null,
    exit: null,
  };
}

export function currentStep(state: MachineState): StepId {
  return state.steps[state.index] ?? 'done';
}

/** Segments of the step indicator: every step before "done"; null on "done". */
export function indicator(state: MachineState): { current: number; total: number } | null {
  const total = state.steps.length - 1;
  if (currentStep(state) === 'done') return null;
  return { current: state.index + 1, total };
}

/** Back is offered while the wallet is not written yet. */
export function canGoBack(state: MachineState): boolean {
  return !state.written;
}

/** Keeps the passkey step only when it is supported (support is known after the start). */
export function withPasskey(state: MachineState, passkey: boolean): MachineState {
  const has = state.steps.includes('passkey');
  if (has === passkey) return state;
  const step = currentStep(state);
  const steps = stepsFor(state.flow, { passkey });
  const index = Math.max(0, steps.indexOf(step === 'passkey' ? 'done' : step));
  return { ...state, steps, index };
}

function leave(state: MachineState, dirty: boolean): MachineState {
  if (state.written) return { ...state, prompt: null, exit: 'done' };
  if (dirty) return { ...state, prompt: 'discard' };
  return { ...state, prompt: null, exit: 'cancel' };
}

export function reduce(state: MachineState, event: MachineEvent): MachineState {
  if (state.exit) return state;
  switch (event.type) {
    case 'open-existing':
      return { ...state, prompt: null, exit: 'done' };
    case 'restart-create':
      return state.flow === 'create' && !state.written
        ? { ...state, index: 0, prompt: null }
        : state;
    case 'forward': {
      if (currentStep(state) === 'done') return { ...state, exit: 'done' };
      // The step after the PIN is only reached by writing the wallet.
      if (currentStep(state) === 'pin' && !state.written) return state;
      return { ...state, index: Math.min(state.index + 1, state.steps.length - 1) };
    }
    case 'written': {
      if (state.written) return state;
      const pin = state.steps.indexOf('pin');
      return { ...state, written: true, prompt: null, index: pin + 1 };
    }
    case 'back': {
      if (state.written) return state;
      if (state.index === 0) return leave(state, event.dirty);
      return { ...state, index: state.index - 1 };
    }
    case 'cancel':
      return leave(state, event.dirty);
    case 'discard':
      // A prompt may close itself before it reports the choice; the choice still stands.
      return { ...state, prompt: null, exit: state.written ? 'done' : 'cancel' };
    case 'keep':
      return { ...state, prompt: null };
  }
}
