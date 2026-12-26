import { chakra } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import dayjs from 'lib/date/dayjs';

export default function HistoryStart({ inline }: { inline?: boolean }) {
  const start = config.chain.historyStart;
  if (!start) return null;

  return (
    <chakra.time dateTime={ start } color="text.muted" textStyle="xs" fontWeight="normal" display="inline-block" ms={ inline ? 1 : undefined }>
      since { dayjs.utc(start).format('D MMM YYYY') }
    </chakra.time>
  );
}
