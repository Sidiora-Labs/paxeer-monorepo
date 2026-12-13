// English startup chunks observed in the frame, including lazy toolbar dependencies.
// Refresh this list when upgrading public/charting_library.
const bundles = [
  'runtime.4d986d07cb97d8edacba.js',
  '7346.a2efeed47130dd4e832c.js',
  'en.4026.6f886b4ecb915f046a50.js',
  'library.f5eaeb6901219f861981.js',
  '9662.03109f673cda5962c847.css',
  'en.1595.df950d1f9617ad24bd45.js',
  '3060.fbb750fd312778403036.css',
  '2603.67a756e92dbe51a30f72.css',
  '5514.81333b83f4e18e9cde99.css',
  '7399.bdaaf55cfdf2cf1aca38.css',
  '2248.362fa6a7ab1f3e3b06c4.css',
  '7769.687807fe02a928ff5a51.css',
  '7125.ee8a75f271c0eade9d69.css',
  '55.fbe45f08e8a580b70f48.css',
  '5666.234fdce3b58e2b7f4b38.css',
  '4632.c0ade5e298b9c20b0703.css',
  '8432.c18381bc85b04ca9ccc7.css',
  '8073.4e8847f52f692b35ff45.css',
  '6107.b8b526751e7230cd2e69.css',
  '3645.ca58330494e035ef62ab.css',
  '8732.c64d758dad3d1c98dd39.css',
  '1227.68542dac293294290d44.css',
  '1335.5f0edd452b4452a9eaf4.css',
  '5877.e211c1f134e8a786af4f.css',
  '1538.b6bc85c0060285eaeced.css',
  '2227.e46f1f2d53203e1fb152.js',
  '361.0b7d3fd5d9c0b7234428.js',
  'line-tools-icons.0be276f665ef833ced55.js',
  '2157.d1cab62b805a1a6282a1.js',
  '3504.6d6bf3e942233dfe76b7.js',
  'floating-toolbars.227af68729a87ca33204.js',
  'en.6822.47590962f825d6e0be73.js',
  '7811.bc4bc25228d45f97e53e.css',
  '5546.681a9e7b91dfc741f79f.css',
  '3762.2ec6c50ea553cf1e0197.css',
  '302.f0da356af4ffe12ac66d.css',
  '5075.8b3ee5b294c55402c5c7.js',
  'chart-bottom-toolbar.44c5ff5339e5cebbbf16.js',
  '2841.9384677f17d8e3fe6f1e.css',
  'user-defined-bars-marks-tooltip.77d8dc2f2d5b3ab9e50a.js',
  'studies.137042b318030eec091b.js',
  'en.2364.344f588a648071b16afe.js',
  '1729.0f1e7f0f19efe1232ab6.css',
  '3547.2cd7133d1e05f50985a5.css',
  '2153.302cc6392cc9f067008b.css',
  '5715.5f6b9b0b26b050b9aaaf.js',
  'chart-widget-gui.6f7c69eb427cab3bfa2e.js',
  '8077.abb400ed43eea3166fbf.css',
  '4814.8f9f36a0b818caadd4c6.css',
  'get-error-card.60b010a94494ccdc034c.js',
  'en.6342.4d8515c4bdb64a890ad7.js',
  '6246.3ecbd24f95eff1b7dd4f.css',
  '6625.8ead11e183058d3b8778.css',
  '4392.f247c8bc262c51d15d8e.css',
  '7241.6134620811847ea8ea05.css',
  '6014.2fec107692917fa3b96b.js',
  'change-interval-dialog.daec8d3a7b6905b9234b.js',
  'en.1962.1cd95b0628d264236589.js',
  '2417.7835cfcd422c2f0478a4.css',
  '8467.683a2458d61cd83980b6.css',
  '9796.0efc740bbb6e80b6cee1.css',
  '3443.937a37795af03888d64a.js',
  '6408.53f95c8edf441cf41f5e.js',
  'drawing-toolbar.f6410fe587830ab66caf.js',
  'study-pane-views.430ecb3d50d053b6e7fa.js',
  'export-data.5e936e4fc17fcb46df55.js',
];

export const chartAssets = [
  '/charting_library/sameorigin.html',
  '/charting_library/charting_library.standalone.js',
  '/chart-chrome.css',
  ...bundles.map(name => '/charting_library/bundles/' + name),
];

const started = new Set<string>();

function eligible() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !document.hidden && !connection?.saveData;
}

/** Only fill the HTTP cache. No script elements, stylesheet application or chart instance. */
export function scheduleChartAssets() {
  let disposed = false;
  let cancel: (() => void) | undefined;
  async function worker() {
    while (!disposed && eligible()) {
      const url = chartAssets.find(path => !started.has(path));
      if (!url) return;
      started.add(url);
      try {
        const response = await fetch(url, { priority: 'low', mode: 'no-cors', credentials: 'include' });
        await response.arrayBuffer();
      } catch {
        // The widget can still request this asset normally.
      }
    }
  }
  function idle() {
    cancel?.();
    if (!eligible() || started.size === chartAssets.length) return;
    const run = () => {
      for (let i = 0; i < 4; i++) void worker();
    };
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(run);
      cancel = () => cancelIdleCallback(id);
    } else {
      const id = setTimeout(run, 150);
      cancel = () => clearTimeout(id);
    }
  }
  idle();
  document.addEventListener('visibilitychange', idle);
  return () => {
    disposed = true;
    cancel?.();
    document.removeEventListener('visibilitychange', idle);
  };
}
