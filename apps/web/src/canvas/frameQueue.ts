/**
 * PF11 — frame queueing for pointer input.
 *
 * Coalesces a burst of pointer-move updates to the latest position per
 * animation frame while preserving the final event. The first update in a
 * frame applies immediately (leading edge) so a single move stays responsive;
 * further updates within the same frame replace the pending value and only the
 * last one is applied at the frame boundary (trailing edge). `flush` applies
 * the pending value synchronously and `cancel` drops it, so a pointer release
 * or loss before the next frame restores a consistent state without rendering
 * an intermediate position.
 *
 * Framework-free: the scheduler is injectable for deterministic tests.
 */
export interface FrameScheduler {
  requestFrame(callback: () => void): number;
  cancelFrame(handle: number): void;
}

export const defaultFrameScheduler: FrameScheduler = {
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (handle) => cancelAnimationFrame(handle),
};

export class PointerFrameQueue {
  private pending: (() => void) | null = null;
  private frameHandle: number | null = null;
  private ledThisFrame = false;
  private readonly scheduler: FrameScheduler;

  constructor(scheduler: FrameScheduler = defaultFrameScheduler) {
    this.scheduler = scheduler;
  }

  /** Queue an update; coalesces to the latest value within the current frame. */
  push(apply: () => void): void {
    if (!this.ledThisFrame) {
      this.ledThisFrame = true;
      this.pending = null;
      apply();
      this.scheduleFrame();
      return;
    }
    this.pending = apply;
    this.scheduleFrame();
  }

  /** Apply the pending update now and end the current frame. */
  flush(): void {
    this.clearFrame();
    this.ledThisFrame = false;
    const pending = this.pending;
    this.pending = null;
    if (pending) pending();
  }

  /** Drop the pending update without applying it (pointer release/loss). */
  cancel(): void {
    this.clearFrame();
    this.ledThisFrame = false;
    this.pending = null;
  }

  /** Whether a trailing update is waiting for the next frame. */
  hasPending(): boolean {
    return this.pending !== null;
  }

  private scheduleFrame(): void {
    if (this.frameHandle === null) {
      this.frameHandle = this.scheduler.requestFrame(() => this.onFrame());
    }
  }

  private onFrame(): void {
    this.frameHandle = null;
    this.ledThisFrame = false;
    const pending = this.pending;
    this.pending = null;
    if (pending) pending();
  }

  private clearFrame(): void {
    if (this.frameHandle !== null) {
      this.scheduler.cancelFrame(this.frameHandle);
      this.frameHandle = null;
    }
  }
}