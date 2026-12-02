// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { mount } from '@/account/test/render';
import { ReadRow } from './SettingsGroup';

vi.mock('@/theme/interface', () => ({ useInterface: () => 'phone' }));

test('a read-only row draws its label in the primary colour, its value in the secondary, with no chevron and no button', async () => {
  const view = await mount(<ReadRow title="Exchange rates" value="Up to date" />);
  try {
    const title = view.query('[data-read-row-title]');
    const value = view.query('[data-read-row-value]');
    expect(title?.textContent).toBe('Exchange rates');
    expect(title?.className).toContain('text-pax-primary');
    expect(value?.textContent).toBe('Up to date');
    expect(value?.className).toContain('text-pax-secondary');
    expect(view.query('button')).toBeNull();
    expect(view.query('svg')).toBeNull();
  } finally {
    await view.unmount();
  }
});
