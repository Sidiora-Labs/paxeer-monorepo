import dynamic from 'next/dynamic';
import React from 'react';

import config from 'configs/app';
import { isInjected } from 'configs/app/features/blockchainInteraction';
import type { ButtonProps } from 'toolkit/chakra/button';
import UserProfileAuth0 from 'ui/snippets/user/profile/auth0/UserProfileDesktop';
import InjectedWalletButton from 'ui/snippets/user/wallet/InjectedWalletButton';
import UserWalletDesktop from 'ui/snippets/user/wallet/UserWalletDesktop';

const UserProfileDynamic = dynamic(() => import('ui/snippets/user/profile/dynamic/UserProfile'), { ssr: false });

interface Props {
  buttonSize?: ButtonProps['size'];
  buttonVariant?: ButtonProps['variant'];
}

const UserProfileDesktop = ({ buttonSize, buttonVariant = 'header' }: Props) => {
  const accountFeature = config.features.account;
  if (isInjected) {
    return (
      <>
        { accountFeature.isEnabled && <UserProfileAuth0 buttonSize={ buttonSize } buttonVariant={ buttonVariant }/> }
        <InjectedWalletButton size={ buttonSize } variant={ buttonVariant }/>
      </>
    );
  }
  if (accountFeature.isEnabled) {
    switch (accountFeature.authProvider) {
      case 'auth0':
        return <UserProfileAuth0 buttonSize={ buttonSize } buttonVariant={ buttonVariant }/>;
      case 'dynamic':
        return <UserProfileDynamic buttonSize={ buttonSize } buttonVariant={ buttonVariant }/>;
      default:
        return null;
    }
  }
  if (config.features.blockchainInteraction.isEnabled) {
    return <UserWalletDesktop buttonSize={ buttonSize } buttonVariant={ buttonVariant }/>;
  }
  return null;
};

export default UserProfileDesktop;
