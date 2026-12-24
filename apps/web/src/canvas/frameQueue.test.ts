import { describe, expect, it } from "vitest";
import { PointerFrameQueue, type FrameScheduler } from "./frameQueue.ts";

/** Deterministic scheduler: frames only run when the test fires them. */
function manualScheduler() {
  let nextHandle = 1;
  const callbacks = new Map<number, () => void>();
  const scheduler: FrameScheduler = {
    requestFrame(callback) {
      const handle = nextHandle++;
      callbacks.set(handle, callback);
      return handle;
    },
    cancelFrame(handle) {
      callbacks.delete(handle);
    },
  };
  return {
    scheduler,
    fireFrame() {
      const pending = [...callbacks.entries()];
      callbacks.clear();
      for (const [, callback] of pending) callback();
    },
    pendingFrames: () => callbacks.size,
  };
}

describe("PF11 PointerFrameQueue", () => {
  it("applies a single move immediately (leading edge)", () => {
    const { scheduler } = manualScheduler();
    const queue = new PointerFrameQueue(scheduler);
    const applied: number[] = [];
    queue.push(() => applied.push(1));
    expect(applied).toEqual([1]);
  });

  it("coalesces a burst to the latest position per frame", () => {
    const { scheduler, fireFrame, pendingFrames } = manualScheduler();
    const queue = new PointerFrameQueue(scheduler);
    const applied: number[] = [];
    // 50 moves within one frame: leading edge applies #1, the rest coalesce.
    for (let i = 1; i <= 50; i += 1) {
      queue.push(() => applied.push(i));
    }
    expect(applied).toEqual([1]);
    expect(queue.hasPending()).toBe(true);
    expect(pendingFrames()).toBe(1);
    fireFrame();
    // Only the last position is rendered at the frame boundary.
    expect(applied).toEqual([1, 50]);
    expect(queue.hasPending()).toBe(false);
  });

  it("preserves the final event when released before the next frame", () => {
    const { scheduler, fireFrame } = manualScheduler();
    const queue = new PointerFrameQueue(scheduler);
    const applied: number[] = [];
    queue.push(() => applied.push(10));
    queue.push(() => applied.push(20));
    queue.push(() => applied.push(30));
    // Release before the frame: flush applies the exact final position once.
    queue.flush();
    expect(applied).toEqual([10, 30]);
    fireFrame();
    expect(applied).toEqual([10, 30]);
  });

  it("cancel drops the pending update and restores a consistent state", () => {
    const { scheduler, fireFrame, pendingFrames } = manualScheduler();
    const queue = new PointerFrameQueue(scheduler);
    const applied: number[] = [];
    queue.push(() => applied.push(1));
    queue.push(() => applied.push(2));
    // Pointer loss: drop the pending intermediate position.
    queue.cancel();
    expect(queue.hasPending()).toBe(false);
    expect(pendingFrames()).toBe(0);
    fireFrame();
    expect(applied).toEqual([1]);
    // A new gesture after loss starts fresh with a leading edge.
    queue.push(() => applied.push(3));
    expect(applied).toEqual([1, 3]);
  });

  it("starts a new leading edge after each frame boundary", () => {
    const { scheduler, fireFrame } = manualScheduler();
    const queue = new PointerFrameQueue(scheduler);
    const applied: number[] = [];
    queue.push(() => applied.push(1));
    queue.push(() => applied.push(2));
    fireFrame();
    expect(applied).toEqual([1, 2]);
    // Next frame: first push applies immediately again.
    queue.push(() => applied.push(3));
    expect(applied).toEqual([1, 2, 3]);
    queue.push(() => applied.push(4));
    fireFrame();
    expect(applied).toEqual([1, 2, 3, 4]);
  });
});