export * from './config.js';
export * from './client.js';
export * from './build.js';
export {
  lookupDomain as lookup,
  registerName as register,
  renewName as renew,
  transferName as transfer,
  setPrimaryName as setPrimary,
} from './client.js';
export {
  decodeNameError,
  getNamesState,
  getRegistrationLimits,
  NameStateError,
  nativeNamesAbi,
  resolveNameAddress,
  resolvePrimaryName,
  type NameErrorCode,
  type NamesState,
} from './native.js';
