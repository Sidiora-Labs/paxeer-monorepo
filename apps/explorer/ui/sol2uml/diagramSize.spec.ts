import { describe, expect, it } from 'vitest';

import { parseSvgSize } from './diagramSize';

const encode = (svg: string) => btoa(svg);

describe('parseSvgSize', () => {
  it('uses explicit SVG dimensions', () => {
    expect(parseSvgSize(encode('<svg width="77457" height="6573"/>'))).toEqual({ width: 77457, height: 6573 });
  });

  it('uses viewBox dimensions when SVG dimensions are absent', () => {
    expect(parseSvgSize(encode('<svg viewBox="0 0 1200 800"/>'))).toEqual({ width: 1200, height: 800 });
  });

  it('uses viewBox dimensions for unit-bearing dimensions and percentage dimensions', () => {
    expect(parseSvgSize(encode('<svg width="100%" height="50pt" viewBox="0 0 1200 800"/>'))).toEqual({ width: 1200, height: 800 });
  });

  it('does not mistake another attribute name for width', () => {
    expect(parseSvgSize(encode('<svg stroke-width="100" viewBox="0 0 1200 800"/>'))).toEqual({ width: 1200, height: 800 });
  });

  it('opens diagrams with no dimensions using a safe fallback', () => {
    expect(parseSvgSize(encode('<svg><text>diagram</text></svg>'))).toEqual({ width: 800, height: 600 });
  });
});
