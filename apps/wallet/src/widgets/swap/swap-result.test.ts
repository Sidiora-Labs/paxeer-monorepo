import { describe, expect, it } from 'vitest';
import { progressCallout, swapResultPicture, type SwapResultInputs } from './swapResultPicture';

const base: SwapResultInputs = {
  executing: false,
  settled: true,
  hasIntent: true,
  progress: null,
  errorKind: null,
  execError: '',
};

const picture = (patch: Partial<SwapResultInputs>) => swapResultPicture({ ...base, ...patch });

describe('swap result picture', () => {
  it('shows progress while signing and for the minimum time', () => {
    expect(picture({ executing: true, progress: 'confirmed' })).toBe('progress');
    expect(picture({ settled: false, progress: 'confirmed' })).toBe('progress');
  });

  it('maps each journal progress', () => {
    expect(picture({ progress: 'confirmed' })).toBe('success');
    expect(picture({ progress: 'pending' })).toBe('timeout');
    expect(picture({ progress: 'partial' })).toBe('failure');
    expect(picture({ progress: 'reverted' })).toBe('failure');
    expect(picture({ progress: 'failed' })).toBe('failure');
  });

  it('maps each classified error', () => {
    expect(picture({ hasIntent: false, errorKind: 'gas', execError: 'x' })).toBe('fees');
    expect(picture({ hasIntent: false, errorKind: 'timeout', execError: 'x' })).toBe('timeout');
    expect(picture({ hasIntent: false, errorKind: 'revert', execError: 'x' })).toBe('failure');
    expect(picture({ hasIntent: false, errorKind: 'ratelimit', execError: 'x' })).toBe('failure');
    expect(picture({ hasIntent: false, execError: 'rejected' })).toBe('failure');
  });

  it('a confirmed swap wins over a stale error kind', () => {
    expect(picture({ progress: 'confirmed', errorKind: 'gas' })).toBe('success');
  });

  it('shows nothing without a swap or an error', () => {
    expect(picture({ hasIntent: false })).toBe('none');
  });
});

describe('progress callout', () => {
  const input = {
    approvalPending: false,
    progress: null,
    completedLegs: 0,
    expectedLegs: 2,
    paySymbol: 'PAX',
    pair: 'PAX to USDC',
  } as const;
  it('names the approval, the step and the pair', () => {
    expect(progressCallout({ ...input, approvalPending: true })).toBe('Approving PAX');
    expect(progressCallout({ ...input, progress: 'partial', completedLegs: 1 })).toBe(
      'Step 2 of 2'
    );
    expect(progressCallout(input)).toBe('PAX to USDC');
  });
});
