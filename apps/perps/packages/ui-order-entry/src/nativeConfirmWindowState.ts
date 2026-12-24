export type NativeConfirmWindowState<T> = {
  key?: string;
  review: T | null;
  pending: boolean;
  acceptLateReview: boolean;
};

export function openNativeConfirmWindow<T>(options: {
  key?: string;
  review: T | null;
  pending: boolean;
}): NativeConfirmWindowState<T> {
  return {
    key: options.key,
    review: options.review,
    pending: options.pending,
    acceptLateReview: options.pending && !options.review,
  };
}

export function updateNativeConfirmWindow<T>(
  state: NativeConfirmWindowState<T>,
  options: {
    key?: string;
    review: T | null;
    pending: boolean;
    allowLateReview?: boolean;
  },
): NativeConfirmWindowState<T> {
  if (!state.key || state.key !== options.key) return state;
  const review =
    state.review ||
    (state.acceptLateReview && options.review ? options.review : null);
  const pending = state.pending && !review ? options.pending : false;
  const acceptLateReview =
    state.acceptLateReview &&
    !review &&
    pending &&
    (options.allowLateReview ?? true);
  if (
    review === state.review &&
    pending === state.pending &&
    acceptLateReview === state.acceptLateReview
  )
    return state;
  return { ...state, review, pending, acceptLateReview };
}
