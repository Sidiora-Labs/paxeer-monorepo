const SURFACE_RUNTIMES = [
  '3415600957600080fd5b363d3d373360601b36523d3d601436013d3d6110175af13d600060003e602e573d6000fd5b3d6000f3',
  '363d3d373360601b36523d3d601436013d3d6110175af13d600060003e6024573d6000fd5b3d6000f3',
] as const;

export const LAUNCHPAD_SURFACE_ADDRESS = '0x0000000000000000000000000000000000001017';

export function isLaunchpadSurfaceRuntime(bytecode?: string | null): boolean {
  if (!bytecode) return false;
  const normalized = bytecode.toLowerCase().replace(/^0x/, '');
  return SURFACE_RUNTIMES.some((runtime) => normalized === runtime);
}
