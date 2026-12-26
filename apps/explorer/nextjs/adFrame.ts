import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import config from 'configs/app';
import { DESKTOP_BANNER_HEIGHT, DESKTOP_BANNER_WIDTH, MOBILE_BANNER_HEIGHT, MOBILE_BANNER_WIDTH, TEXT_MAX_HEIGHT } from 'ui/shared/ad/consts';

import { adFramePolicy, marketplaceBannerPolicy, type AdSlot } from './csp/policies/ad';
import { resolveRequestProfile } from './middlewares/appProfile';

interface Placement {
  slot: AdSlot;
  loader: string;
  setup: string;
  height: number;
}

function placement(path: string): Placement | undefined {
  const { adsText, adsBanner } = config.features;
  if (path === 'text' && adsText.isEnabled) {
    return {
      slot: 'text',
      height: TEXT_MAX_HEIGHT,
      loader: 'https://cdn.adx.ws/scripts/loader.js',
      setup: `
        slot.className = 'sevioads';
        slot.dataset.zone = '${ adsText.sevio.zone }';
        window.sevioads = [[${ JSON.stringify(adsText.sevio) }]];
      `,
    };
  }

  const match = /^(coinzilla|slise|adbutler)-(desktop|mobile)$/.exec(path);
  if (!match || !adsBanner.isEnabled) return;
  const provider = match[1];
  if (provider !== adsBanner.provider && !('additionalProvider' in adsBanner && provider === adsBanner.additionalProvider)) return;

  const mobile = match[2] === 'mobile';
  const width = mobile ? MOBILE_BANNER_WIDTH : DESKTOP_BANNER_WIDTH;
  const height = mobile ? MOBILE_BANNER_HEIGHT : DESKTOP_BANNER_HEIGHT;

  switch (provider) {
    case 'coinzilla':
      return {
        slot: provider,
        height,
        loader: 'https://coinzillatag.com/lib/display.js',
        setup: `
          slot.className = 'coinzilla';
          slot.dataset.zone = 'C-26660bf627543e46851';
          window.coinzilla_display = [{zone:'26660bf627543e46851', width:'${ width }', height:'${ height }'}];
        `,
      };
    case 'slise':
      return {
        slot: provider,
        height,
        loader: 'https://v1.slise.xyz/scripts/embed.js',
        setup: `
          const id = ${ JSON.stringify(config.chain.name || '').replaceAll('<', '\\u003c') };
          const ad = document.createElement('ins');
          ad.className = 'adsbyslise';
          Object.assign(ad.dataset, { adSlot: id, adPub: 'pub-10', adFormat: '${ width }x${ height }' });
          ad.style.cssText = 'display:block;width:${ width }px;height:${ height }px';
          const box = document.createElement('div');
          box.style.cssText = ad.style.cssText;
          ad.append(box);
          slot.append(ad);
          window.adsbyslise = [{slot: id}];
        `,
      };
    case 'adbutler': {
      if (!('adButler' in adsBanner)) return;
      const settings = adsBanner.adButler.config[mobile ? 'mobile' : 'desktop'];
      if (!settings || !/^\d+$/.test(settings.id) || Number(settings.width) !== width || Number(settings.height) !== height) return;
      const id = Number(settings.id);
      if (!Number.isSafeInteger(id) || id <= 0) return;
      return {
        slot: provider,
        height,
        loader: 'https://servedbyadbutler.com/app.js',
        setup: `
          slot.id = 'placement_${ id }_0';
          window.AdButler = {ads: [{
            handler: opt => window.AdButler.register(182226, ${ id }, [${ width }, ${ height }], slot.id, opt),
            opt: {place: 0, keywords: '', domain: 'servedbyadbutler.com', click: 'CLICK_MACRO_PLACEHOLDER'}
          }]};
        `,
      };
    }
  }
}

function bootstrap({ slot, height, loader, setup }: Placement) {
  return `(() => {
    const slot = document.querySelector('div');
    ${ setup }
    let lastHeight = 0;
    const frames = new WeakMap();
    function update() {
      const media = Array.from(slot.querySelectorAll('img,iframe,video,canvas')).some(node => {
        if (node.offsetWidth <= 1 || node.offsetHeight <= 1 || getComputedStyle(node).visibility === 'hidden') return false;
        if (node instanceof HTMLImageElement) return node.complete && node.naturalWidth > 1;
        if (node instanceof HTMLIFrameElement) return frames.has(node) && frames.get(node) === node.src;
        return true;
      });
      const filled = media || slot.innerText.trim().length > 0;
      const height = filled ? ${ slot === 'text' ? `Math.min(${ height }, slot.offsetHeight)` : height } : 0;
      if (height === lastHeight) return;
      lastHeight = height;
      parent.postMessage(height ? {status: 'loaded', height} : {status: 'empty'}, '*');
    }
    function empty() {
      if (!lastHeight) parent.postMessage({status: 'empty'}, '*');
    }
    document.addEventListener('load', event => {
      const node = event.target;
      if (node instanceof HTMLIFrameElement && (node.srcdoc || (node.src && node.src !== 'about:blank'))) {
        frames.set(node, node.src);
      }
      update();
    }, true);
    new MutationObserver(update).observe(slot, {childList: true, subtree: true, attributes: true, characterData: true});
    new ResizeObserver(update).observe(slot);
    const script = document.createElement('script');
    script.src = '${ loader }';
    script.onerror = empty;
    script.onload = () => setTimeout(empty, ${ slot === 'text' ? 1000 : 5000 });
    document.head.append(script);
  })();`;
}

export function adFrame(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (/^\/assets\/configs\/marketplace_banner_content\.\w+$/.test(pathname)) {
    const response = NextResponse.next();
    response.headers.set('Content-Security-Policy', marketplaceBannerPolicy);
    response.headers.set('Referrer-Policy', 'no-referrer');
    return response;
  }
  if (!pathname.startsWith('/ad-frame/')) return;

  const ad = placement(pathname.slice('/ad-frame/'.length));
  if (!ad || search || req.method !== 'GET' || req.headers.get('sec-fetch-dest') !== 'iframe' || resolveRequestProfile(req) === 'private') {
    return new NextResponse(null, { status: 404 });
  }

  const script = bootstrap(ad);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Advertisement</title>
    <style>
      html,body { margin:0; overflow:hidden; }
      body { font: 16px/24px system-ui,sans-serif; color:#202735; }
      a { color:#215ecc; }
      @media (max-width: 600px) { body { font-size:12px; line-height:18px; color:#50596a; } }
      @media (prefers-color-scheme: dark) { body { color:#e4e7ed; } a { color:#85afff; } }
      .sevioads * { font:inherit; }
      .sevioads strong { font-weight:bold; }
    </style></head><body><div></div><script>${ script }</script></body></html>`;

  return new NextResponse(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': adFramePolicy(ad.slot, script),
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
