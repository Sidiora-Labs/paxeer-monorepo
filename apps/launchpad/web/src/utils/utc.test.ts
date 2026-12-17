import { expect, it } from 'vitest';
import { formatUtc } from './utc';

it('pins timestamps to UTC across calendar boundaries', () => {
  expect(formatUtc('2026-12-17T00:02:31+01:00')).toBe('2026-12-16 23:02:31 UTC');
  expect(formatUtc('invalid')).toBe('—');
});
