import { chakra } from '@chakra-ui/react';
import React from 'react';

import type { NavGroupItem, NavItem } from 'types/client/navigation';

import { Button } from 'toolkit/chakra/button';
import { useDisclosure } from 'toolkit/hooks/useDisclosure';
import IconSvg from 'ui/shared/IconSvg';
import NativePopover from 'ui/snippets/overlays/NativePopover';

import LightningLabel from '../LightningLabel';
import { checkRouteHighlight } from '../utils';
import NavLink from './NavLink';

interface Props {
  item: NavGroupItem;
}

const NavLinkGroup = ({ item }: Props) => {
  const { open, onOpenChange, onClose, onOpen } = useDisclosure();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const panelId = React.useId();
  const anchorName = `--navigation-${ panelId.replace(/[^\w-]/g, '') }`;
  const isHighlighted = checkRouteHighlight(item.subItems);

  const pinned = React.useRef(false);
  const groups = Array.isArray(item.subItems[0]) ?
    item.subItems as Array<Array<NavItem>> : [ item.subItems.flat() ];

  const handleEnter = React.useCallback((event: React.PointerEvent) => {
    if (event.pointerType === 'mouse') onOpen();
  }, [ onOpen ]);
  const handleLeave = React.useCallback((event: React.PointerEvent) => {
    if (event.pointerType === 'mouse' && !event.currentTarget.contains(document.activeElement)) onClose();
  }, [ onClose ]);
  const handleClick = React.useCallback(() => {
    if (open && pinned.current) onClose();
    else {
      pinned.current = true;
      onOpen();
    }
  }, [ open, onOpen, onClose ]);
  React.useEffect(() => {
    if (!open) pinned.current = false;
  }, [ open ]);

  return (
    <chakra.li listStyleType="none" onPointerEnter={ handleEnter } onPointerLeave={ handleLeave }>

      <Button
        ref={ triggerRef }
        onClick={ handleClick }
        aria-controls={ panelId }
        aria-haspopup="dialog"
        css={{ anchorName }}
        data-label="nav-group"
        variant="plain"
        size="sm"
        px={ 0 }
        gap={ 1 }
        h="55px"
        fontSize="15px"
        fontWeight="medium"
        color={ item.isActive ? 'accent' : 'text.primary' }
        bg="transparent"
        _hover={{ color: 'accent' }}
        aria-label={ item.text }
        aria-expanded={ open }
        { ...(item.isActive ? { 'data-selected': true } : {}) }
        { ...(open ? { 'data-active': true } : {}) }
      >
        { item.text }
        { isHighlighted && <LightningLabel iconColor="accent"/> }
        <IconSvg
          aria-hidden={ true }
          name="arrows/east-mini"
          boxSize={ 4 }
          transform={ open ? 'rotate(90deg)' : 'rotate(-90deg)' }
        />
      </Button>
      <NativePopover
        id={ panelId }
        open={ open }
        onOpenChange={ onOpenChange }
        anchorRef={ triggerRef }
        anchorName={ anchorName }
        aria-label={ `${ item.text } navigation` }
        bg="raised"
        borderWidth="var(--chakra-border-widths-1)"
        borderColor="hairline"
        borderRadius="8px"
        borderTopWidth="3px"
        borderTopColor="accent"
        boxShadow="md"
        w="248px"
        py={ 1 }
        css={{
          '@supports (position-area: bottom)': {
            positionAnchor: anchorName,
            positionArea: 'bottom span-left',
            justifySelf: 'end',
            inset: 'auto',
            margin: 0,
          },
        }}
      >
        { groups.filter(group => group.length).map(group => (
          <chakra.ul key={ group[0].text } _notFirst={{ borderTopWidth: '1px', borderColor: 'hairline' }}>
            { group.map(link => <NavLink key={ link.text } item={ link } onClick={ onClose }/>) }
          </chakra.ul>
        )) }
      </NativePopover>
    </chakra.li>
  );
};

export default React.memo(NavLinkGroup);
