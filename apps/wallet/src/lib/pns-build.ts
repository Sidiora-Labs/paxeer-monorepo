import { createNameBuilder } from '@sidioralabs/paxeer-wallet-core/names';
import { namesPorts } from './pns';

export * from '@sidioralabs/paxeer-wallet-core/names';

export const {
  buildRenewName,
  buildTransferName,
  buildSetWebsite,
  buildSetPrimaryName,
  buildRegisterName,
  completeRegisterName,
  signNameBuild,
  nameReviews,
} = createNameBuilder(namesPorts);
