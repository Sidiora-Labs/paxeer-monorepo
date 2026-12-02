/** Durations in seconds. `fast` … `draw` are the motion tokens; the rest serve existing animations. */
export const motionDurations = {
  stagger: 0.06,
  quick: 0.3,
  fade: 0.4,
  intro: 0.7,
  progress: 0.8,
  scan: 2,
  fast: 0.15,
  normal: 0.2,
  slow: 0.35,
  settle: 0.5,
  shimmer: 1.5,
  splash: 3,
  exit: 0.6,
} as const;

/**
 * The motion tokens in ms. Every one of them becomes `--motion-<name>` and is 0 under reduced motion.
 * popup 160 (small) / 180 (large) in, 120 out; dialog panel 220 over a 200 backdrop; push 350; sheet 400.
 */
export const MOTION_TOKENS_MS = {
  fast: 150,
  normal: 200,
  slow: 350,
  'popup-in': 160,
  'popup-in-large': 180,
  'popup-out': 120,
  page: 200,
  expand: 200,
  indicator: 250,
  layout: 300,
  draw: 500,
  push: 350,
  sheet: 400,
  backdrop: 200,
  dialog: 220,
  keyboard: 250,
  shake: 300,
  'palette-out': 120,
  morph: 270,
} as const;

export type MotionToken = keyof typeof MOTION_TOKENS_MS;

/** Standard ease (0.2, 0, 0, 1). */
export const motionEase: [number, number, number, number] = [0.2, 0, 0, 1];
/** Ease-out for entering pieces (0.05, 0.7, 0.1, 1). */
export const motionEaseOut: [number, number, number, number] = [0.05, 0.7, 0.1, 1];
/** Push and pop of a stack page and the sheet present (0.32, 0.72, 0, 1). */
export const motionEasePush: [number, number, number, number] = [0.32, 0.72, 0, 1];

/** A copy control shows its check this long; a toast stays this long. */
export const COPY_FEEDBACK_MS = 1200;
export const TOAST_DURATION_MS = 2000;

/** Number changes: a spring, no count-up on first mount. */
export const numberSpring = { type: 'spring' as const, stiffness: 400, damping: 35 };

/** Kept for existing callers; page transitions no longer use a spring. */
export const springMotion = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 28,
};

export const drawerSpringMotion = {
  type: 'spring' as const,
  stiffness: 300,
  damping: 30,
  mass: 0.8,
};

/** Stack push: the page slides in from the trailing edge; the page beneath moves by `pushUnderOffset`. */
export const pushMotion = { duration: MOTION_TOKENS_MS.push / 1000, ease: motionEasePush };
/** Stack pop: the same curve and duration. */
export const popMotion = { duration: MOTION_TOKENS_MS.push / 1000, ease: motionEasePush };
/** Fraction of its width the page beneath a push travels (−30 %). */
export const pushUnderOffset = -0.3;
/** Sheet present. */
export const sheetMotion = { duration: MOTION_TOKENS_MS.sheet / 1000, ease: motionEasePush };
/** A sheet leaving after a dismiss gesture or action. */
export const sheetDismissMotion = {
  duration: 0.25,
  ease: [0.4, 0, 1, 1] as [number, number, number, number],
};
/** Pinned actions riding with the on-screen keyboard. */
export const keyboardMotion = {
  duration: MOTION_TOKENS_MS.keyboard / 1000,
  ease: [0.17, 0.59, 0.4, 0.77] as [number, number, number, number],
};

/** Command palette: enter by a spring from y −8 and scale 0.97; exit over `palette-out`; highlight by a spring. */
export const paletteEnterSpring = { type: 'spring' as const, stiffness: 560, damping: 40 };
export const paletteHighlightSpring = { type: 'spring' as const, stiffness: 480, damping: 38 };
export const paletteEnterFrom = { y: -8, scale: 0.97 };
