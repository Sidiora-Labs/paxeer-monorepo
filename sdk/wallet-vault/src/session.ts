export type IdleMinutes = 1 | 5 | 15 | 30;
export type KeptIdleMinutes = 5 | 15 | 30 | 60;
type SessionIdleMinutes = IdleMinutes | KeptIdleMinutes;
export type LockReason =
  | 'idle'
  | 'hidden'
  | 'age'
  | 'manual'
  | 'sign-out'
  | 'another-page'
  | 'pagehide';

export interface SessionHolding {
  clear(): void;
}

export interface SessionChannel {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: EventListener): void;
  removeEventListener(type: 'message', listener: EventListener): void;
  close(): void;
}

export interface SessionOptions<Timer, Idle extends SessionIdleMinutes = IdleMinutes> {
  now: () => number;
  setTimeout: (callback: () => void, delay: number) => Timer;
  clearTimeout: (timer: Timer) => void;
  idleMinutes?: Idle;
  kept?: boolean;
  channel?: SessionChannel;
}

export class SessionError extends Error {
  constructor(
    readonly code:
      | 'SESSION_LOCKED'
      | 'SESSION_IDLE_INVALID'
      | 'SESSION_CHANNEL_ATTACHED'
      | 'SESSION_CLEAR_FAILED'
      | 'SESSION_CHANNEL_FAILED'
      | 'SESSION_LISTENER_FAILED'
  ) {
    super(code);
  }
}

const MINUTE = 60_000;
const MAX_AGE = 8 * 60 * MINUTE;
const LOCK_REASONS: readonly LockReason[] = [
  'idle',
  'hidden',
  'age',
  'manual',
  'sign-out',
  'another-page',
  'pagehide',
];

function isIdleMinutes(value: unknown): value is SessionIdleMinutes {
  return value === 1 || value === 5 || value === 15 || value === 30 || value === 60;
}

export class WalletSession<
  Holding extends SessionHolding,
  Timer,
  Idle extends SessionIdleMinutes = IdleMinutes,
> {
  private holding: Holding | undefined;
  private unlockedAt = 0;
  private lastActivity = 0;
  private hiddenAt: number | undefined;
  private idle: Idle;
  private timer: { handle: Timer } | undefined;
  private channel: SessionChannel | undefined;
  private readonly unlockListeners = new Set<() => void>();
  private readonly listeners = new Set<(reason: LockReason) => void>();

  constructor(private readonly options: SessionOptions<Timer, Idle>) {
    const idle = options.idleMinutes === undefined ? (options.kept ? 15 : 5) : options.idleMinutes;
    if (!isIdleMinutes(idle) || (options.kept ? idle === 1 : idle === 60))
      throw new SessionError('SESSION_IDLE_INVALID');
    this.idle = idle as Idle;
    if (options.channel) this.attachChannel(options.channel);
  }

  get state(): 'locked' | 'unlocked' {
    this.checkDeadlines();
    return this.holding === undefined ? 'locked' : 'unlocked';
  }

  get idleMinutes(): Idle {
    this.checkDeadlines();
    return this.idle;
  }

  unlock(holding: Holding): void {
    if (this.holding !== undefined) {
      if (this.options.kept) this.holding.clear();
      else this.lock('manual');
    }
    const now = this.options.now();
    this.holding = holding;
    this.unlockedAt = now;
    this.lastActivity = now;
    if (this.hiddenAt !== undefined) this.hiddenAt = now;
    this.schedule();
  }

  snapshot(): { unlockedAt: number; lastActivity: number; idleMinutes: Idle } | undefined {
    this.checkDeadlines();
    return this.holding === undefined
      ? undefined
      : {
          unlockedAt: this.unlockedAt,
          lastActivity: this.lastActivity,
          idleMinutes: this.idle,
        };
  }

  resume(
    holding: Holding,
    timing: { unlockedAt: number; lastActivity: number; idleMinutes: Idle }
  ): void {
    const wasLocked = this.holding === undefined;
    if (this.holding !== holding) this.holding?.clear();
    this.holding = holding;
    this.unlockedAt = timing.unlockedAt;
    this.lastActivity = timing.lastActivity;
    this.idle = timing.idleMinutes;
    this.checkDeadlines();
    this.schedule();
    if (wasLocked && this.holding) for (const listener of this.unlockListeners) listener();
  }

  use<Result>(callback: (holding: Holding) => Result): Result {
    this.checkDeadlines();
    if (this.holding === undefined) throw new SessionError('SESSION_LOCKED');
    return callback(this.holding);
  }

  activity(): void {
    this.checkDeadlines();
    if (this.holding === undefined || this.hiddenAt !== undefined) return;
    this.lastActivity = this.options.now();
    this.schedule();
  }

  setHidden(hidden: boolean): void {
    this.checkDeadlines();
    if (hidden) {
      this.hiddenAt ??= this.options.now();
    } else {
      this.hiddenAt = undefined;
    }
    this.schedule();
  }

  setIdleMinutes(minutes: number): void {
    if (!isIdleMinutes(minutes) || (this.options.kept ? minutes === 1 : minutes === 60))
      throw new SessionError('SESSION_IDLE_INVALID');
    this.checkDeadlines();
    if (minutes === this.idle) return;
    this.applyIdle(minutes as Idle);
    this.send({ type: 'idle', minutes });
  }

  onLock(listener: (reason: LockReason) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  lock(reason: LockReason = 'manual'): void {
    this.endSession(reason, true);
  }

  attachChannel(channel: SessionChannel): () => void {
    if (this.channel) throw new SessionError('SESSION_CHANNEL_ATTACHED');
    this.channel = channel;
    channel.addEventListener('message', this.receive);
    return () => {
      if (this.channel !== channel) return;
      channel.removeEventListener('message', this.receive);
      this.channel = undefined;
    };
  }

  onUnlock(listener: () => void): () => void {
    this.unlockListeners.add(listener);
    return () => {
      this.unlockListeners.delete(listener);
    };
  }

  release(): void {
    this.holding?.clear();
    this.holding = undefined;
    this.cancelTimer();
  }

  dispose(): void {
    try {
      if (this.options.kept) this.release();
      else this.lock('manual');
    } finally {
      this.channel?.removeEventListener('message', this.receive);
      this.channel = undefined;
      this.listeners.clear();
      this.unlockListeners.clear();
    }
  }

  private readonly receive = (event: Event): void => {
    if (!(event instanceof MessageEvent)) return;
    const message: unknown = event.data;
    if (typeof message !== 'object' || message === null) return;
    if (
      'type' in message &&
      message.type === 'lock' &&
      'reason' in message &&
      LOCK_REASONS.some((reason) => reason === message.reason)
    ) {
      this.endSession('another-page', false);
    } else if (
      'type' in message &&
      message.type === 'idle' &&
      'minutes' in message &&
      isIdleMinutes(message.minutes) &&
      (this.options.kept ? message.minutes !== 1 : message.minutes !== 60)
    ) {
      this.checkDeadlines();
      this.applyIdle(message.minutes as Idle);
    }
  };

  private applyIdle(minutes: Idle): void {
    this.idle = minutes;
    this.checkDeadlines();
    this.schedule();
  }

  private checkDeadlines(): void {
    if (this.holding === undefined) return;
    const now = this.options.now();
    if (now >= this.unlockedAt + MAX_AGE) this.lock('age');
    else if (
      !this.options.kept &&
      this.hiddenAt !== undefined &&
      now >= this.hiddenAt + this.idle * MINUTE
    ) {
      this.lock('hidden');
    } else if (now >= this.lastActivity + this.idle * MINUTE) this.lock('idle');
  }

  private cancelTimer(): void {
    if (this.timer === undefined) return;
    this.options.clearTimeout(this.timer.handle);
    this.timer = undefined;
  }

  private schedule(): void {
    this.cancelTimer();
    if (this.holding === undefined) return;
    const deadline = Math.min(
      this.unlockedAt + MAX_AGE,
      this.lastActivity + this.idle * MINUTE,
      this.options.kept || this.hiddenAt === undefined
        ? Infinity
        : this.hiddenAt + this.idle * MINUTE
    );
    this.timer = {
      handle: this.options.setTimeout(
        () => {
          this.timer = undefined;
          this.checkDeadlines();
          this.schedule();
        },
        Math.max(0, deadline - this.options.now())
      ),
    };
  }

  private send(
    message: { type: 'lock'; reason: LockReason } | { type: 'idle'; minutes: SessionIdleMinutes }
  ): void {
    try {
      this.channel?.postMessage(message);
    } catch {
      throw new SessionError('SESSION_CHANNEL_FAILED');
    }
  }

  private endSession(reason: LockReason, broadcast: boolean): void {
    const holding = this.holding;
    this.holding = undefined;
    this.cancelTimer();
    let failure: SessionError | undefined;
    if (holding !== undefined) {
      try {
        holding.clear();
      } catch {
        failure = new SessionError('SESSION_CLEAR_FAILED');
      }
    }
    if (broadcast) {
      try {
        this.send({ type: 'lock', reason });
      } catch {
        failure ??= new SessionError('SESSION_CHANNEL_FAILED');
      }
    }
    // A manual lock also cancels a restore that has not installed its holding yet.
    if (
      holding !== undefined ||
      (this.options.kept && (reason === 'manual' || reason === 'sign-out'))
    ) {
      for (const listener of this.listeners) {
        try {
          listener(reason);
        } catch {
          failure ??= new SessionError('SESSION_LISTENER_FAILED');
        }
      }
    }
    if (failure) throw failure;
  }
}

export type KeptSessionOptions<Timer, Idle extends KeptIdleMinutes = KeptIdleMinutes> =
  SessionOptions<Timer, Idle>;

export class KeptWalletSession<
  Holding extends SessionHolding,
  Timer,
  Idle extends KeptIdleMinutes = KeptIdleMinutes,
> extends WalletSession<Holding, Timer, Idle> {
  constructor(options: KeptSessionOptions<Timer, Idle>) {
    super({ ...options, kept: true });
  }
}
