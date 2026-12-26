import { Box, Stack, Text, chakra } from '@chakra-ui/react';
import React from 'react';

import { route } from 'nextjs-routes';

import { InjectedContext, useBrowserSession } from 'lib/web3/injected';
import { Button } from 'toolkit/chakra/button';
import { DialogBody, DialogContent, DialogHeader, DialogRoot } from 'toolkit/chakra/dialog';
import { Link } from 'toolkit/chakra/link';

const InjectedProvider = ({ children }: { children: React.ReactNode }) => {
  const { context, wallets, pending, error, close, connect } = useBrowserSession();
  const [ feedback, setFeedback ] = React.useState('');
  const address = context.session?.address;

  const selectWallet = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    const selected = wallets.find(wallet => wallet.id === event.currentTarget.value);
    if (selected) void connect(selected);
  }, [ connect, wallets ]);

  const copy = React.useCallback(async() => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setFeedback('Address copied.');
    } catch {
      setFeedback('Select the address to copy it manually.');
    }
  }, [ address ]);

  React.useEffect(() => setFeedback(''), [ address, context.isOpen ]);

  return (
    <InjectedContext.Provider value={ context }>
      { children }
      <DialogRoot open={ context.isOpen } onOpenChange={ close } placement="center" lazyMount unmountOnExit>
        <DialogContent maxW="min(26rem, 92vw)">
          <DialogHeader>{ address ? 'My wallet' : 'Connect wallet' }</DialogHeader>
          <DialogBody>
            { address ? (
              <Stack gap={ 4 }>
                <Link href={ route({ pathname: '/address/[hash]', query: { hash: address } }) } onClick={ close } overflowWrap="anywhere">
                  { address }
                </Link>
                <Button variant="outline" onClick={ copy }>Copy address</Button>
                { feedback && <Text role="status">{ feedback }</Text> }
                <Button onClick={ context.disconnect }>Disconnect</Button>
              </Stack>
            ) : (
              <Stack gap={ 3 }>
                { !wallets.length && <Text role="status">No wallet was found in this browser.</Text> }
                { wallets.map(wallet => (
                  <Button
                    key={ wallet.id }
                    variant="outline"
                    justifyContent="flex-start"
                    minH="44px"
                    disabled={ pending }
                    value={ wallet.id }
                    onClick={ selectWallet }
                  >
                    { wallet.icon && <chakra.img src={ wallet.icon } alt="" boxSize={ 6 }/> }
                    <Box as="span" truncate>{ wallet.name }</Box>
                  </Button>
                )) }
                { pending && <Text role="status">Check your wallet to approve the connection.</Text> }
                { error && <Text role="alert">{ error }</Text> }
              </Stack>
            ) }
          </DialogBody>
        </DialogContent>
      </DialogRoot>
    </InjectedContext.Provider>
  );
};

export default InjectedProvider;
