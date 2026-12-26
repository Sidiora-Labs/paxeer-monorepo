export interface DiagramSize {
  width: number;
  height: number;
}

const FALLBACK_SIZE = { width: 800, height: 600 } satisfies DiagramSize;

export function parseSvgSize(svgData: string): DiagramSize {
  try {
    const svg = atob(svgData);
    const tag = svg.match(/<svg\b[^>]*>/i)?.[0] || '';
    const read = (name: string) => {
      // Unit-bearing dimensions are resolved by the viewBox in the browser.
      const value = tag.match(new RegExp(`(?:^|\\s)${ name }\\s*=\\s*["']([^"']+)["']`, 'i'))?.[1]?.trim();
      if (!value || !/^\d+(?:\.\d+)?$/.test(value)) return undefined;
      const number = Number(value);
      return Number.isFinite(number) && number > 0 ? number : undefined;
    };
    const width = read('width');
    const height = read('height');
    const viewBox = tag.match(/\bviewBox=["']([^"']+)["']/i)?.[1]?.trim().split(/[\s,]+/).map(Number);
    const viewBoxWidth = viewBox?.[2] && Number.isFinite(viewBox[2]) && viewBox[2] > 0 ? viewBox[2] : undefined;
    const viewBoxHeight = viewBox?.[3] && Number.isFinite(viewBox[3]) && viewBox[3] > 0 ? viewBox[3] : undefined;
    return { width: width || viewBoxWidth || FALLBACK_SIZE.width, height: height || viewBoxHeight || FALLBACK_SIZE.height };
  } catch {
    return FALLBACK_SIZE;
  }
}
