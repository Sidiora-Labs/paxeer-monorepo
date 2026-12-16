import React from 'react';

import config from 'configs/app';
import { useColorModeValue } from 'toolkit/chakra/color-mode';
import { IconButton } from 'toolkit/chakra/icon-button';
import { Image } from 'toolkit/chakra/image';
import { PopoverRoot, PopoverTrigger } from 'toolkit/chakra/popover';
import IconSvg from 'ui/shared/IconSvg';
import NetworkMenuContent from 'ui/snippets/networkMenu/NetworkMenuContent';
import useNetworkMenu from 'ui/snippets/networkMenu/useNetworkMenu';

import { utilityControl } from './control';

const NetworkMenu = () => {
  const menu = useNetworkMenu();
  const icon = config.UI.navigation.icon;
  const src = useColorModeValue(icon.default, icon.dark || icon.default);

  return (
    <PopoverRoot
      positioning={{ placement: 'bottom-end', offset: { mainAxis: 6 } }}
      lazyMount
      open={ menu.open }
      onOpenChange={ menu.onOpenChange }
    >
      <PopoverTrigger>
        <IconButton { ...utilityControl } aria-label="Network menu">
          <Image
            src={ src }
            alt=""
            boxSize={ 5 }
            filter={{ _light: icon.dark ? undefined : 'brightness(0)' }}
            fallback={ <IconSvg name="networks" boxSize={ 5 }/> }
          />
        </IconButton>
      </PopoverTrigger>
      <NetworkMenuContent items={ menu.data } tabs={ menu.availableTabs }/>
    </PopoverRoot>
  );
};

export default React.memo(NetworkMenu);
