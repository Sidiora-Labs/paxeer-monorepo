import mixpanel from './client';

export default function reset() {
  if (!mixpanel) {
    return;
  }
  mixpanel.reset();
}
