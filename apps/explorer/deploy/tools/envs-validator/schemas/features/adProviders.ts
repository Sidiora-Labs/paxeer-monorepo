import * as yup from 'yup';

import { SUPPORTED_AD_BANNER_PROVIDERS, SUPPORTED_AD_TEXT_PROVIDERS } from 'types/client/adProviders';
import type { AdBannerProviders, AdTextProviders } from 'types/client/adProviders';

const unknownProvider = '${path} must be one of ${values}. Unknown provider, ads disabled.';

export const adProviders = {
  NEXT_PUBLIC_AD_TEXT_PROVIDER: yup.string<AdTextProviders>().oneOf(SUPPORTED_AD_TEXT_PROVIDERS, unknownProvider),
  NEXT_PUBLIC_AD_BANNER_PROVIDER: yup.string<AdBannerProviders>().oneOf(SUPPORTED_AD_BANNER_PROVIDERS, unknownProvider),
};
