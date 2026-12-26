import React from 'react';

import shortenString from 'lib/shortenString';
import { useInjectedWallet } from 'lib/web3/injected';
import type { ButtonProps } from 'toolkit/chakra/button';
import { Button } from 'toolkit/chakra/button';

interface Props {
  size?: ButtonProps['size'];
  variant?: ButtonProps['variant'];
  onSelect?: () => void;
}

const InjectedWalletButton = ({ size, variant, onSelect }: Props) => {
  const wallet = useInjectedWallet();
  const address = wallet?.session?.address;
  const handleClick = React.useCallback(() => {
    onSelect?.();
    wallet?.open();
  }, [ wallet, onSelect ]);

  if (!wallet) return null;

  return (
    <Button
      size={ size }
      variant={ variant }
      onClick={ handleClick }
      aria-haspopup="dialog"
      aria-label={ address ? `My wallet ${ address }` : undefined }
    >
      { address ? shortenString(address, 10) : 'Connect' }
    </Button>
  );
};

export default InjectedWalletButton;
