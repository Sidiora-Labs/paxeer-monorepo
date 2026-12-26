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
  // The client adds these URLs automatically, including the search query on results pages.
  const urls: Record<string, unknown> = {
    $current_url: window.location.href,
    $referrer: document.referrer,
    $initial_referrer: mixpanel.get_property('$initial_referrer'),
  };
  const overrides: Record<string, string> = {};
  for (const [ key, value ] of Object.entries(urls)) {
    if (typeof value === 'string' && /[?&]q=/.test(value)) {
      overrides[key] = value.split('?')[0];
    }
  }
  mixpanel.track(type, { ...properties, ...overrides }, optionsOrCallback, callback);
}
