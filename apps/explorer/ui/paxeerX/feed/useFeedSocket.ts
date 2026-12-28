import useSocketWithFallback from 'lib/socket/useSocketWithFallback';
import { SECOND } from 'toolkit/utils/consts';

export const FEED_FALLBACK_REFETCH_INTERVAL = 5 * SECOND;
export const FEED_OVERVIEW_BUFFER_LIMIT = 200;
export const FEED_HISTORY_BUFFER_LIMIT = 50;

interface Params {
  topic: string;
  isDisabled: boolean;
  onJoin?: () => void;
}

export default function useFeedSocket(params: Params) {
  return useSocketWithFallback({ ...params, interval: FEED_FALLBACK_REFETCH_INTERVAL });
}
