export const chartLibraryPath = '/charting_library/';
export const chartLoader = chartLibraryPath + 'charting_library.standalone.js';
export const chartEntry = chartLoader + '?v=0b0e7d540d185b10';
export const chartBundle = chartLibraryPath + 'bundles/library.f5eaeb6901219f861981.js';

// The bootstrap and hydrated component can overlap. Both observe one script,
// even if the first route unmounts while the request is in flight.
export function loadChartEntry(entry: string) {
  return new Promise<void>((resolve, reject) => {
    if (window.TradingView) return resolve();
    const existing = document.querySelector<HTMLScriptElement>('script[data-chart-entry]');
    const script = existing ?? document.createElement('script');
    function finish() {
      script.removeEventListener('error', finish);
      script.removeEventListener('load', finish);
      if (window.TradingView) resolve();
      else {
        script.remove();
        reject(new Error('Chart entry unavailable'));
      }
    }
    script.addEventListener('load', finish);
    script.addEventListener('error', finish);
    if (!existing) {
      script.dataset.chartEntry = '';
      script.src = entry;
      document.head.appendChild(script);
    }
  });
}

// Only request scripts for an actual coin visit. Do not execute the frame
// bundle in the page or speculate on every link visible on the home screen.
function warmCoinChart(scripts: string[]) {
  function warm(path: string) {
    if (!/^\/coin\/0x[\da-f]{40}\/?$/i.test(path)) return;
    for (const src of scripts) {
      const hint = document.createElement('link');
      hint.rel = 'preload';
      hint.as = 'script';
      hint.href = src;
      document.head.appendChild(hint);
    }
    document.removeEventListener('click', onClick, true);
  }
  function onClick(event: MouseEvent) {
    if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (link?.origin === location.origin && !link.target) warm(link.pathname);
  }
  document.addEventListener('click', onClick, true);
  warm(location.pathname);
}

export const chartHints = `(${warmCoinChart.toString()})(${JSON.stringify([chartEntry, chartBundle])})`;
