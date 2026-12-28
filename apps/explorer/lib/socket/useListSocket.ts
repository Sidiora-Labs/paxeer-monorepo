import React from 'react';

import { SECOND } from 'toolkit/utils/consts';

import { useIsDocumentVisible } from './useSocketBuffer';
import useSocketWithFallback from './useSocketWithFallback';

const INTERVAL = 10 * SECOND;
const JOIN_GRACE = 5 * SECOND;
const MAX_INTERVAL = 60 * SECOND;

// Keep the last successful snapshot and let the list control retries, including rate limits.
export const liveListOptions = {
  retry: false,
  throwOnError: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  refetchIntervalInBackground: false,
};

export type ListRefetch = () => Promise<{ isError: boolean }>;

interface Params {
  topic?: string;
  isDisabled: boolean;
  refetch?: ListRefetch;
}

export default function useListSocket({ topic, isDisabled, refetch }: Params) {
  const { channel, isJoined, refetchInterval, isSocketDown } = useSocketWithFallback({ topic, isDisabled, interval: INTERVAL });
  const visible = useIsDocumentVisible();
  const [ overdue, setOverdue ] = React.useState(false);
  const needsRefresh = React.useRef(false);
  const delay = React.useRef(INTERVAL);

  React.useEffect(() => {
    if (isDisabled || isJoined) {
      setOverdue(false);
      return;
    }
    const timer = window.setTimeout(() => setOverdue(true), JOIN_GRACE);
    return () => window.clearTimeout(timer);
  }, [ isDisabled, isJoined, topic ]);

  const paused = Boolean(refetchInterval && (isSocketDown || overdue));
  React.useEffect(() => {
    if (paused) needsRefresh.current = true;
  }, [ paused ]);

  React.useEffect(() => {
    if (isDisabled || !refetch) {
      needsRefresh.current = false;
      delay.current = INTERVAL;
      return;
    }
    if (!visible || document.visibilityState === 'hidden') return;

    if (isJoined && needsRefresh.current) {
      needsRefresh.current = false;
      delay.current = INTERVAL;
      void refetch();
      return;
    }
    if (!refetchInterval) return;

    // Start the first interval with the snapshot, so the join grace fits inside it.
    let active = true;
    let timer: number;
    const poll = async() => {
      if (document.visibilityState === 'hidden') return;
      const result = await refetch();
      if (!active) return;
      delay.current = result.isError ? Math.min(delay.current * 2, MAX_INTERVAL) : INTERVAL;
      timer = window.setTimeout(poll, delay.current);
    };
    timer = window.setTimeout(poll, delay.current);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [ isDisabled, isJoined, refetch, refetchInterval, visible ]);

  return { channel, paused };
}
