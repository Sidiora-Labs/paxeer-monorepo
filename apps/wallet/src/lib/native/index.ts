export { getNativeBridge, isNativeShell } from './bridge';
export type { PaxeerNativePlugin, NativeListenerHandle, NativeErrorCode } from './bridge';
export { addBiometricSlot, removeBiometricSlot } from './biometric-slot';
export { startResumeLock, coverWallet, RESUME_LOCK_MS } from './resume-lock';
export { startDeepLinks, appLinkRoute, PAIRING_URI_EVENT } from './deep-links';
