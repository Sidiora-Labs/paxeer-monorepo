import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { TradeTime } from './trade-time';

it('shows the local clock and date while retaining the exact instant', () => {
  const date = new Date(2026, 0, 2, 3, 4, 5);
  const html = renderToStaticMarkup(<TradeTime seconds={String(date.getTime() / 1000)} />);
  expect(html).toContain(date.toISOString());
  expect(html).toMatch(/03:04:05<br\s*\/?>2026-01-02/);
});

it.each([undefined, '', 'bad', '9223372036854775807'])('shows a dash for unavailable time %s', seconds => {
  expect(renderToStaticMarkup(<TradeTime seconds={seconds} />)).toContain('>—</td>');
});
