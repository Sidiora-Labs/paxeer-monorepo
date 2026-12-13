import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FreshnessNotice } from './freshness-notice';

it.each(['idle', 'loading'] as const)('requires a confirmed empty market while the stream is %s', stream => {
  const render = (noTradesYet: boolean) => renderToStaticMarkup(
    <FreshnessNotice freshness="unavailable" stream={stream} error={null}
      noTradesYet={noTradesYet} onReconnect={() => {}} />
  );
  expect(render(false)).toBe('');
  expect(render(true)).toContain('Waiting for trades');
});
