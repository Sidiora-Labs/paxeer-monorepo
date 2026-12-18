import mixpanel from './client';
import type { EventTypes, EventPayload } from './utils';

type TrackFnArgs = Parameters<NonNullable<typeof mixpanel>['track']>;

export default function logEvent<EventType extends EventTypes>(
  type: EventType,
  properties?: EventPayload<EventType>,
  optionsOrCallback?: TrackFnArgs[2],
  callback?: TrackFnArgs[3],
) {
  if (!mixpanel) {
    return;
  }
  mixpanel.track(type, properties, optionsOrCallback, callback);
}
