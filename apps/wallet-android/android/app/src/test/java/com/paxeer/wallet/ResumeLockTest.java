package com.paxeer.wallet;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ResumeLockTest {
    @Test
    public void firstLaunchAndDuplicateResumeDoNotLock() {
        ResumeLock lock = new ResumeLock();
        assertNull(lock.resume(100));
        lock.background(200);
        assertNotNull(lock.resume(30_200));
        assertNull(lock.resume(30_201));
        assertTrue(lock.isPending());
    }

    @Test
    public void defaultThresholdIncludesExactlyThirtySeconds() {
        ResumeLock lock = new ResumeLock();
        lock.background(100);
        assertNull(lock.resume(30_099));
        assertFalse(lock.isPending());
        lock.background(40_000);
        ResumeLock.Resumed resumed = lock.resume(70_000);
        assertEquals(30_000, resumed.backgroundMs);
        assertTrue(lock.isPending());
        assertTrue(lock.acknowledge(resumed.generation));
        assertFalse(lock.isPending());
    }

    @Test
    public void duplicateBackgroundDoesNotResetTheClock() {
        ResumeLock lock = new ResumeLock();
        lock.background(0);
        lock.background(25_000);
        assertEquals(30_000, lock.resume(30_000).backgroundMs);
    }

    @Test
    public void shortVisitsDoNotAccumulateBackgroundTime() {
        ResumeLock lock = new ResumeLock();
        for (long start = 0; start < 100_000; start += 20_000) {
            lock.background(start);
            assertNull(lock.resume(start + 19_000));
        }
        assertFalse(lock.isPending());
    }

    @Test
    public void configurationChangesTheThresholdAndZeroLocksImmediately() {
        ResumeLock lock = new ResumeLock();
        lock.configure(5_000);
        lock.background(100);
        assertEquals(5_000, lock.resume(5_100).backgroundMs);
        lock.configure(0);
        lock.background(6_000);
        assertEquals(0, lock.resume(6_000).backgroundMs);
    }

    @Test
    public void staleAcknowledgementsCannotUncoverANewerResume() {
        ResumeLock lock = new ResumeLock();
        lock.background(0);
        ResumeLock.Resumed first = lock.resume(30_000);
        lock.background(31_000);
        ResumeLock.Resumed second = lock.resume(61_000);
        assertFalse(lock.acknowledge(0));
        assertFalse(lock.acknowledge(first.generation));
        assertTrue(lock.isPending());
        assertTrue(lock.acknowledge(second.generation));
        assertFalse(lock.acknowledge(second.generation));
        assertFalse(lock.isPending());
    }

    @Test
    public void shortResumeDoesNotReleaseAnUnfinishedLock() {
        ResumeLock lock = new ResumeLock();
        lock.background(0);
        ResumeLock.Resumed resumed = lock.resume(30_000);
        lock.background(31_000);
        assertNull(lock.resume(31_500));
        assertTrue(lock.isPending());
        assertTrue(lock.acknowledge(resumed.generation));
    }

    @Test
    public void elapsedTimeIsNeverNegative() {
        ResumeLock lock = new ResumeLock();
        lock.configure(0);
        lock.background(100);
        assertEquals(0, lock.resume(50).backgroundMs);
    }

    @Test(expected = IllegalArgumentException.class)
    public void negativeIntervalIsRefused() {
        new ResumeLock().configure(-1);
    }

    @Test(expected = IllegalArgumentException.class)
    public void oversizedIntervalIsRefused() {
        new ResumeLock().configure(Long.MAX_VALUE);
    }
}
