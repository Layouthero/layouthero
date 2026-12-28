import type { gifPlayback } from "@layouthero/core";
export { gifPlayback } from "@layouthero/core";

type Playback = NonNullable<ReturnType<typeof gifPlayback>>;

export function frameAt({ ends, loopCount }: Playback, time: number): number {
  const duration = ends[ends.length - 1]!;
  if (loopCount !== 0 && time >= duration * ((loopCount ?? 0) + 1)) return ends.length - 1;
  const within = time % duration;
  let left = 0;
  let right = ends.length - 1;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (within < ends[middle]!) right = middle;
    else left = middle + 1;
  }
  return left;
}

export class MotionClock {
  private now: number | null = null;
  private elapsed = 0;
  private drawn = -Infinity;

  /** The active elapsed time when a draw is allowed, or null between drawing opportunities. */
  tick(now: number, paused = false): number | null {
    if (!paused && this.now !== null) this.elapsed += now - this.now;
    this.now = now;
    if (now - this.drawn < 1000 / 30) return null;
    this.drawn = now;
    return this.elapsed;
  }

  suspend(): void {
    this.now = null;
  }

  restart(): void {
    this.suspend();
    this.elapsed = 0;
  }
}
