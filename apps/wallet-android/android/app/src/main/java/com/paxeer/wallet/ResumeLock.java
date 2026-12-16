package com.paxeer.wallet;

/** Monotonic times are supplied by the activity; this policy has no Android dependency. */
public final class ResumeLock {
    public static final long DEFAULT_AFTER_MS = 30_000;
    private long afterMs = DEFAULT_AFTER_MS;
    private long backgroundAt = -1;
    private long generation;
    private long pendingGeneration;

    public void configure(long afterMs) {
        if (afterMs < 0 || afterMs > Integer.MAX_VALUE) {
            throw new IllegalArgumentException("Invalid resume lock interval.");
        }
        this.afterMs = afterMs;
    }

    public void background(long nowMs) {
        if (backgroundAt < 0) {
            backgroundAt = nowMs;
        }
    }

    public Resumed resume(long nowMs) {
        if (backgroundAt < 0) {
            return null;
        }
        long elapsed = Math.max(0, nowMs - backgroundAt);
        backgroundAt = -1;
        if (elapsed < afterMs) {
            return null;
        }
        pendingGeneration = ++generation;
        return new Resumed(elapsed, pendingGeneration);
    }

    public boolean acknowledge(long generation) {
        if (generation == 0 || generation != pendingGeneration) {
            return false;
        }
        pendingGeneration = 0;
        return true;
    }

    public boolean isPending() {
        return pendingGeneration != 0;
    }

    public static final class Resumed {
        public final long backgroundMs;
        public final long generation;

        Resumed(long backgroundMs, long generation) {
            this.backgroundMs = backgroundMs;
            this.generation = generation;
        }
    }
}
