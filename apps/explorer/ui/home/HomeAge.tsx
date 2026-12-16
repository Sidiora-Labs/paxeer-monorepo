import React from 'react';

import { useSettingsContext } from 'lib/contexts/settings';
import dayjs from 'lib/date/dayjs';
import useTimeAgoIncrement from 'lib/hooks/useTimeAgoIncrement';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tooltip } from 'toolkit/chakra/tooltip';

const HomeAge = ({ timestamp, isLoading }: { timestamp: string | null; isLoading?: boolean }) => {
  const settings = useSettingsContext();
  const age = useTimeAgoIncrement(timestamp || '', !isLoading);
  const time = settings?.isLocalTime ? dayjs(timestamp) : dayjs(timestamp).utc();
  const label = age?.replace(/^(\d+)(s|m) ago$/, (_, count, unit) =>
    `${ count } ${ unit === 's' ? 'sec' : 'min' }${ count === '1' ? '' : 's' } ago`,
  );
  return (
    <Skeleton loading={ isLoading } fontSize="13px" color="text.muted" flexShrink={ 0 } w="fit-content">
      <Tooltip content={ time.format('llll') } disabled={ isLoading || !timestamp }>
        <span>{ label || '—' }</span>
      </Tooltip>
    </Skeleton>
  );
};

export default React.memo(HomeAge);
