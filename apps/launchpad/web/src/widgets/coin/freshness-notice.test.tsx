import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FreshnessNotice, type FreshnessNoticeProps } from './freshness-notice';

function renderNotice(props: Omit<FreshnessNoticeProps, 'onReconnect'>) {
  return renderToStaticMarkup(<FreshnessNotice {...props} onReconnect={() => {}} />);
}

it('shows no chip for a current market with trades', () => {
  expect(renderNotice({ freshness: 'current', stream: 'live', error: null, noTradesYet: false })).toBe('');
});

it('shows only the outage notice when the stream fails at startup', () => {
  const html = renderNotice({ freshness: 'unavailable', stream: 'stale', error: 'NETWORK_INTERRUPTED', noTradesYet: false });
  expect(html).toContain('Updates off');
  expect(html).not.toContain('Waiting for trades');
});

it.each(['idle', 'loading'] as const)('does not infer an empty market while stats are pending and the stream is %s', stream => {
  expect(renderNotice({ freshness: 'unavailable', stream, error: null, noTradesYet: false })).toBe('');
  expect(renderNotice({ freshness: 'unavailable', stream, error: null, noTradesYet: true })).toContain('Waiting for trades');
});

it('shows the waiting chip for a confirmed empty market until the first trade', () => {
  const live = { freshness: 'current', stream: 'live', error: null } as const;
  expect(renderNotice({ ...live, noTradesYet: true })).toContain('Waiting for trades');
  expect(renderNotice({ ...live, noTradesYet: false })).toBe('');
});
