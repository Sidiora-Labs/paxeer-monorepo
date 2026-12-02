export { ShellWidget } from './ShellWidget';
export type { AppRoute } from './useAppRoute';
export { useAppRoute } from './useAppRoute';
export { useNotificationLifecycle } from './useNotificationLifecycle';
export { ShellProvider } from './ShellProvider';
export { useShell, useShellHeader, useFrame, usePinnedArea, usePinnedPlacement } from './useShell';
export { ShellPinnedActions } from './ShellPinnedActions';
export {
  getShellRoute,
  registerShellHost,
  registerShellRoute,
  type DesktopPageHint,
  type DesktopWidth,
  type ShellRouteDefinition,
} from './registerShellRoute';
export { InterfaceGate, GateLoading } from './InterfaceGate';
export {
  InterfaceWatch,
  type InterfaceWatchInput,
  type InterfaceWatchProps,
} from './InterfaceWatch';
export { useViewAdapters, type ViewAdapters } from './useViewAdapters';
export { ShellServices } from './ShellServices';
export { ShellSessionHosts } from './ShellSessionHosts';
export { WindowLayer, type WindowLayerProps } from './WindowLayer';
export type {
  FrameKind,
  HeaderAction,
  HeaderConfig,
  HeaderVariant,
  ShellApi,
  ToastInput,
} from './context';
export type { ShellFrame, ShellLocation, SheetFrame } from './navigator';
