import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import QRCode from 'qrcode';
import jpeg from 'jpeg-js';
import { Pairings, pairingUri, type Pairing } from '../src/pairing.js';
import { readQr } from '../src/qr.js';

const uri = () => `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`;

describe('pairing detection', () => {
  it('reports a valid pairing once with the top-level HTTPS origin', () => {
    const events: Pairing[] = [];
    const pairings = new Pairings((event) => events.push(event));
    const value = uri();
    expect(pairings.report(value, 'https://dapp.test/path')).toBe(true);
    expect(pairings.report(value, 'https://dapp.test/next')).toBe(false);
    expect(pairings.report(value, 'https://other.test')).toBe(false);
    expect(events).toEqual([{ uri: value, origin: 'https://dapp.test' }]);
    expect(pairings.list()).toEqual(events);
    pairings.clear();
    expect(pairings.list()).toEqual([]);
  });
  it.each(['', 'wc:bad@2', 'https://dapp.test', 'wc:topic@1?bridge=https://example.test'])('ignores malformed URI %s', (value) => {
    expect(pairingUri(value)).toBeUndefined();
  });
  it('drains pending pairings without allowing delivered URIs to be reported again', () => {
    const events: Pairing[] = [];
    const pairings = new Pairings((event) => events.push(event));
    const first = uri();
    const next = uri();
    pairings.report(first, 'https://dapp.test/');
    expect(pairings.drain()).toEqual([{ uri: first, origin: 'https://dapp.test' }]);
    expect(pairings.drain()).toEqual([]);
    expect(pairings.report(first, 'https://dapp.test/')).toBe(false);
    expect(pairings.report(next, 'https://dapp.test/')).toBe(true);
    expect(pairings.drain()).toEqual([{ uri: next, origin: 'https://dapp.test' }]);
    expect(events).toHaveLength(2);
  });
  it('rejects duplicate parameters and missing relay information', () => {
    expect(pairingUri(`${uri()}&relay-protocol=irn`)).toBeUndefined();
    expect(pairingUri(uri().replace('relay-protocol=irn&', ''))).toBeUndefined();
  });
  it('never trusts an opaque or insecure origin', () => {
    const events: Pairing[] = [];
    const pairings = new Pairings((event) => events.push(event));
    for (const origin of ['null', '', 'about:blank', 'http://dapp.test']) expect(pairings.report(uri(), origin)).toBe(false);
    expect(events).toEqual([]);
  });
  it('decodes an actual generated QR in a JPEG frame', () => {
    const value = uri();
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const scale = 6;
    const size = (qr.modules.size + 8) * scale;
    const data = Buffer.alloc(size * size * 4, 255);
    for (let y = 0; y < qr.modules.size; y++) for (let x = 0; x < qr.modules.size; x++) {
      if (!qr.modules.get(y, x)) continue;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        const offset = (((y + 4) * scale + dy) * size + (x + 4) * scale + dx) * 4;
        data[offset] = data[offset + 1] = data[offset + 2] = 0;
      }
    }
    expect(readQr(jpeg.encode({ data, width: size, height: size }, 95).data)).toBe(value);
  });
  it('ignores malformed frames', () => { expect(readQr(Buffer.from('not an image'))).toBeUndefined(); });
});
