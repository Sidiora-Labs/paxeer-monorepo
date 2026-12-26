import { describe, expect, it } from 'vitest';

import { isLaunchpadSurfaceRuntime } from './launchpadSurfaces';

const runtime51 = '0x3415600957600080fd5b363d3d373360601b36523d3d601436013d3d6110175af13d600060003e602e573d6000fd5b3d6000f3';
const runtime41 = '0x363d3d373360601b36523d3d601436013d3d6110175af13d600060003e6024573d6000fd5b3d6000f3';

describe('isLaunchpadSurfaceRuntime', () => {
  it.each([ runtime51, runtime41 ])('matches only the complete runtime %s', (runtime) => {
    expect(isLaunchpadSurfaceRuntime(runtime)).toBe(true);
    expect(isLaunchpadSurfaceRuntime(runtime.slice(2).toUpperCase())).toBe(true);
    expect(isLaunchpadSurfaceRuntime(`${ runtime }00`)).toBe(false);
    expect(isLaunchpadSurfaceRuntime(runtime.slice(0, -2))).toBe(false);
    expect(isLaunchpadSurfaceRuntime(runtime.replace('1017', '1018'))).toBe(false);
  });

  it('ignores missing bytecode', () => {
    expect(isLaunchpadSurfaceRuntime(null)).toBe(false);
    expect(isLaunchpadSurfaceRuntime(undefined)).toBe(false);
  });
});
