// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import { useExploreSettings } from './column-settings';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test('phone watchlist starts in grid until a view is chosen, without changing Explore', () => {
  const root = createRoot(document.createElement('div'));
  const views: string[] = [];
  function Probe() {
    const [watch] = useExploreSettings('grid');
    const [explore] = useExploreSettings();
    views.push(watch.view, explore.view);
    return null;
  }
  const key = 'sidiora.explore.settings.v1';
  try {
    act(() => root.render(<Probe />));
    expect(views.slice(-2)).toEqual(['grid', 'table']);
    expect(localStorage.getItem(key)).toBeNull();
    localStorage.setItem(key, JSON.stringify({ view: 'table' }));
    act(() => root.render(<Probe key="saved" />));
    expect(views.slice(-2)).toEqual(['table', 'table']);
  } finally {
    act(() => root.unmount());
    localStorage.removeItem(key);
  }
});
