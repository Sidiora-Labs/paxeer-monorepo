import { describe, expect, it } from "vitest";
import {
  openNativeConfirmWindow,
  updateNativeConfirmWindow,
} from "../packages/ui-order-entry/src/nativeConfirmWindowState";

type Review = { shownBound: { key: string; price: string } };
const review = (price: string): Review => ({
  shownBound: { key: "buy", price },
});

describe("native confirm window state", () => {
  it("accepts the first late review for the open key and clears pending", () => {
    const opened = openNativeConfirmWindow({
      key: "buy",
      review: null,
      pending: true,
    });
    const updated = updateNativeConfirmWindow(opened, {
      key: "buy",
      review: review("3030"),
      pending: false,
    });
    expect(updated.review).toEqual(review("3030"));
    expect(updated.pending).toBe(false);
    expect(
      updateNativeConfirmWindow(updated, {
        key: "buy",
        review: review("3040"),
        pending: false,
      }).review,
    ).toEqual(review("3030"));
  });

  it("keeps a shown review and ignores another key", () => {
    const opened = openNativeConfirmWindow({
      key: "buy",
      review: review("3030"),
      pending: false,
    });
    expect(
      updateNativeConfirmWindow(opened, {
        key: "sell",
        review: review("2970"),
        pending: false,
      }),
    ).toBe(opened);
  });

  it("does not add an estimated renewal after a good quote was shown", () => {
    const opened = openNativeConfirmWindow<Review>({
      key: "buy",
      review: null,
      pending: false,
    });
    const updated = updateNativeConfirmWindow(opened, {
      key: "buy",
      review: review("3030"),
      pending: false,
    });
    expect(updated.review).toBeNull();
    expect(updated.pending).toBe(false);
  });

  it("does not reintroduce pending after opening with a good quote", () => {
    const opened = openNativeConfirmWindow({
      key: "buy",
      review: review("3030"),
      pending: false,
    });
    expect(
      updateNativeConfirmWindow(opened, {
        key: "buy",
        review: null,
        pending: true,
      }),
    ).toBe(opened);
  });

  it("returns the same object when an update changes nothing", () => {
    const opened = openNativeConfirmWindow({
      key: "buy",
      review: null,
      pending: true,
    });
    expect(
      updateNativeConfirmWindow(opened, {
        key: "buy",
        review: null,
        pending: true,
      }),
    ).toBe(opened);
  });

  it("does not accept a review after pending ended without one", () => {
    const opened = openNativeConfirmWindow({
      key: "buy",
      review: null,
      pending: true,
    });
    const ended = updateNativeConfirmWindow(opened, {
      key: "buy",
      review: null,
      pending: false,
      allowLateReview: false,
    });
    expect(ended.pending).toBe(false);
    expect(
      updateNativeConfirmWindow(ended, {
        key: "buy",
        review: review("3030"),
        pending: false,
      }),
    ).toBe(ended);
  });
});
