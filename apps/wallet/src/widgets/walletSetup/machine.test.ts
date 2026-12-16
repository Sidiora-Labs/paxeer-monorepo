import { describe, expect, it } from 'vitest';
import {
  canGoBack,
  currentStep,
  indicator,
  reduce,
  startMachine,
  stepsFor,
  withPasskey,
  type MachineEvent,
  type MachineState,
} from './machine';

function run(state: MachineState, ...events: MachineEvent[]): MachineState {
  return events.reduce(reduce, state);
}

describe('setup step machine', () => {
  it('add_mode_skips_the_pin_step', () => {
    for (const flow of ['create', 'restore', 'import'] as const) {
      let state = startMachine(flow, { passkey: true, add: true });
      expect(state.steps).toEqual(
        flow === 'create' ? ['phrase', 'confirm', 'done'] : ['entry', 'done']
      );
      expect(withPasskey(state, true)).toBe(state);
      if (flow === 'create') state = reduce(state, { type: 'forward' });
      expect(reduce(state, { type: 'forward' })).toBe(state);
      state = reduce(state, { type: 'written' });
      expect(currentStep(state)).toBe('done');
      expect(canGoBack(state)).toBe(false);
      expect(indicator(state)).toBeNull();
      expect(reduce(state, { type: 'forward' }).exit).toBe('done');
    }
  });
  it('lists the steps of each flow, with and without passkeys', () => {
    expect(stepsFor('create', { passkey: true })).toEqual([
      'phrase',
      'confirm',
      'pin',
      'passkey',
      'done',
    ]);
    expect(stepsFor('restore', { passkey: true })).toEqual(['entry', 'pin', 'passkey', 'done']);
    expect(stepsFor('import', { passkey: false })).toEqual(['entry', 'pin', 'done']);
  });

  it('moves forward to the PIN and only past it once the wallet is written', () => {
    let state = run(
      startMachine('create', { passkey: true }),
      { type: 'forward' },
      { type: 'forward' }
    );
    expect(currentStep(state)).toBe('pin');
    state = reduce(state, { type: 'forward' });
    expect(currentStep(state)).toBe('pin');
    state = reduce(state, { type: 'written' });
    expect(currentStep(state)).toBe('passkey');
    expect(canGoBack(state)).toBe(false);
    state = run(state, { type: 'forward' }, { type: 'forward' });
    expect(state.exit).toBe('done');
  });

  it('goes back one step, and leaves from the first step', () => {
    let state = run(startMachine('restore', { passkey: false }), { type: 'forward' });
    expect(currentStep(state)).toBe('pin');
    state = reduce(state, { type: 'back', dirty: true });
    expect(currentStep(state)).toBe('entry');
    expect(state.exit).toBeNull();
    expect(reduce(state, { type: 'back', dirty: false }).exit).toBe('cancel');
  });

  it('asks before discarding entered values; keep stays, discard leaves', () => {
    const asking = reduce(startMachine('import', { passkey: false }), {
      type: 'cancel',
      dirty: true,
    });
    expect(asking.prompt).toBe('discard');
    expect(asking.exit).toBeNull();
    const kept = reduce(asking, { type: 'keep' });
    expect(kept.prompt).toBeNull();
    expect(kept.exit).toBeNull();
    expect(currentStep(kept)).toBe('entry');
    const left = reduce(asking, { type: 'discard' });
    expect(left.exit).toBe('cancel');
    // A prompt that closed itself first (keep, then the choice) still discards.
    expect(reduce(kept, { type: 'discard' }).exit).toBe('cancel');
  });

  it('cancels at once without entered values, and ends as done once written', () => {
    expect(
      reduce(startMachine('create', { passkey: true }), { type: 'cancel', dirty: false }).exit
    ).toBe('cancel');
    const written = run(
      startMachine('import', { passkey: true }),
      { type: 'forward' },
      { type: 'written' }
    );
    expect(reduce(written, { type: 'cancel', dirty: true }).exit).toBe('done');
    expect(reduce(written, { type: 'back', dirty: true })).toBe(written);
  });

  it('ignores events once ended', () => {
    const ended = reduce(startMachine('create', { passkey: true }), {
      type: 'cancel',
      dirty: false,
    });
    expect(reduce(ended, { type: 'forward' })).toBe(ended);
  });

  it('adds or drops the passkey step and keeps the place', () => {
    let state = run(startMachine('create', { passkey: false }), { type: 'forward' });
    state = withPasskey(state, true);
    expect(state.steps).toContain('passkey');
    expect(currentStep(state)).toBe('confirm');
    const atPasskey = run(state, { type: 'forward' }, { type: 'written' });
    expect(currentStep(withPasskey(atPasskey, false))).toBe('done');
  });

  it('counts indicator segments up to the step before done', () => {
    const state = startMachine('create', { passkey: true });
    expect(indicator(state)).toEqual({ current: 1, total: 4 });
    const done = run(
      startMachine('import', { passkey: false }),
      { type: 'forward' },
      { type: 'written' }
    );
    expect(indicator(done)).toBeNull();
  });
});

function confirm_without_a_phrase_restarts_the_create_steps() {
  const confirm = reduce(startMachine('create', { passkey: true }), { type: 'forward' });
  expect(currentStep(confirm)).toBe('confirm');
  const start = reduce(confirm, { type: 'restart-create' });
  expect(currentStep(start)).toBe('phrase');
  expect(start.exit).toBeNull();
  expect(start.written).toBe(false);
  const written = run(confirm, { type: 'forward' }, { type: 'written' });
  expect(reduce(written, { type: 'restart-create' })).toBe(written);
}
it(
  confirm_without_a_phrase_restarts_the_create_steps.name,
  confirm_without_a_phrase_restarts_the_create_steps
);

function opening_an_existing_wallet_ends_an_unwritten_setup() {
  const state = reduce(startMachine('restore', { passkey: false }), { type: 'open-existing' });
  expect(state.exit).toBe('done');
  expect(state.prompt).toBeNull();
  expect(state.written).toBe(false);
  expect(reduce(state, { type: 'forward' })).toBe(state);
}
it(
  opening_an_existing_wallet_ends_an_unwritten_setup.name,
  opening_an_existing_wallet_ends_an_unwritten_setup
);
