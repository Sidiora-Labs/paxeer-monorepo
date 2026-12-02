import { expect, test, vi } from 'vitest';
import { swapPaletteItems, takePaletteCloser } from './palette';

test('the swap settings item opens the swap page with the slippage overlay and hands its closer to the view once', () => {
  const items = swapPaletteItems({
    settings: 'Swap settings',
    slippage: 'Slippage tolerance',
    slippageTitle: 'Slippage',
  });
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    id: 'swap-settings',
    group: 'settings',
    title: 'Swap settings',
  });
  expect(items[0].keywords).toEqual(['Slippage tolerance', 'Slippage']);
  const close = vi.fn();
  const navigate = vi.fn();
  const openOverlay = vi.fn(() => close);
  items[0].run({ navigate, openOverlay } as never);
  expect(navigate).toHaveBeenCalledWith({ screen: 'swap' });
  expect(openOverlay).toHaveBeenCalledWith('slippage');
  expect(takePaletteCloser('slippage')).toBe(close);
  expect(takePaletteCloser('slippage')).toBeUndefined();
});
