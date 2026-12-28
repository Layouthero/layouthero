import { describe, expect, it } from "vitest";
import { gifPlayback, frameAt, MotionClock } from "./motionClock.ts";
import gifs from "../../../../packages/core/src/__fixtures__/gif-cases.json";

function fixture(name: string) {
  return Uint8Array.from(atob(gifs.find((gif) => gif.name === name)!.bytes), (char) => char.charCodeAt(0));
}

describe("Play GIF timing", () => {
  it("uses the same individual delays as gifInfo and stops on the last frame for a GIF with no loop block", () => {
    const short = gifPlayback(fixture("short-delays"))!;
    expect(short.ends).toEqual([50, 70]);
    expect(gifPlayback(fixture("delay-one-is-a-tenth"))?.ends).toEqual([100, 400]);
    const once = { ...short, loopCount: null };
    expect([0, 49, 50, 69, 70, 10_000].map((time) => frameAt(once, time))).toEqual([0, 0, 1, 1, 1, 1]);
  });

  it("repeats either forever or the stated number of times after the first play", () => {
    const forever = gifPlayback(fixture("short-delays"))!;
    expect([70, 139, 140].map((time) => frameAt(forever, time))).toEqual([0, 1, 0]);
    const twice = { ...forever, loopCount: 1 };
    expect([70, 119, 120, 139, 140].map((time) => frameAt(twice, time))).toEqual([0, 0, 1, 1, 1]);
  });

  it("plays the readable prefix of a GIF with a damaged trailing frame once", () => {
    const gif = fixture("short-delays");
    const broken = new Uint8Array([...gif.subarray(0, -1), 0x2c, 0, 0]);
    expect(gifPlayback(broken)).toEqual({ ends: [50, 70], loopCount: null });
    expect(gifPlayback(fixture("still"))).toBeNull();
  });

  it("shares elapsed time, limits drawings to 30 Hz, and skips paused and hidden time", () => {
    const clock = new MotionClock();
    expect(clock.tick(10)).toBe(0);
    expect(clock.tick(26)).toBeNull();
    expect(clock.tick(44)).toBe(34);
    clock.suspend();
    expect(clock.tick(5000, true)).toBe(34);
    expect(clock.tick(5100, true)).toBe(34);
    clock.suspend();
    expect(clock.tick(6000)).toBe(34);
    expect(clock.tick(6050)).toBe(84);
    clock.restart();
    expect(clock.tick(6090)).toBe(0);
  });
});
