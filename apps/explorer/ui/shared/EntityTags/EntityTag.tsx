import type { HTMLChakraProps } from '@chakra-ui/react';
import React from 'react';

import type { EntityTag as TEntityTag } from './types';

import * as mixpanel from 'lib/mixpanel/index';
import { Link, LinkExternalIcon } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tag } from 'toolkit/chakra/tag';

import EntityTagIcon from './EntityTagIcon';
import EntityTagTooltip from './EntityTagTooltip';
import { getTagName, getTagLinkParams } from './utils';

interface Props extends HTMLChakraProps<'span'> {
  data: TEntityTag;
  addressHash?: string;
  isLoading?: boolean;
  noLink?: boolean;
  noColors?: boolean;
}

const EntityTag = ({ data, addressHash, isLoading, noLink, noColors, ...rest }: Props) => {
  const linkParams = !noLink ? getTagLinkParams(data) : undefined;
  const hasLink = Boolean(linkParams);
  const iconColor = (!noColors && data.meta?.textColor) || 'icon.secondary';

  const handleLinkClick = React.useCallback(() => {
    if (!linkParams?.href) {
      return;
    }

    mixpanel.logEvent(mixpanel.EventTypes.PAGE_WIDGET, {
      Type: 'Address tag',
      Info: data.slug,
      URL: linkParams.href,
    });
  }, [ linkParams?.href, data.slug ]);

  if (isLoading) {
    return <Skeleton loading borderRadius="pill" w="100px" h="24px"/>;
  }

  const text = (() => {
    if (data.meta?.warpcastHandle) {
      return `@${ data.meta.warpcastHandle }`;
    }

    return getTagName(data, addressHash);
  })();

  return (
    <EntityTagTooltip data={ data }>
      <Link
        external={ hasLink }
        href={ linkParams?.href }
        onClick={ hasLink ? handleLinkClick : undefined }
        noIcon
        cursor={ hasLink ? 'pointer' : 'default' }
        { ...rest }
      >
        <Tag
          borderRadius="pill"
          borderWidth="1px"
          borderColor="hairline"
          fontSize="12px"
          bg={ !noColors ? data.meta?.bgColor : undefined }
          color={ !noColors ? data.meta?.textColor : undefined }
          startElement={ <EntityTagIcon data={ data } addressHash={ addressHash } noColors={ noColors }/> }
          truncated
          endElement={ hasLink ? <LinkExternalIcon color={ iconColor }/> : null }
          endElementProps={ hasLink ? { ml: -1 } : undefined }
          _hover={ hasLink ? { opacity: 0.76 } : undefined }
          variant={ hasLink ? 'clickable' : 'subtle' }
        >
          { text }
        </Tag>
      </Link>
    </EntityTagTooltip>
  );
};

export default React.memo(EntityTag);
