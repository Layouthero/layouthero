import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultPause } from "./asyncWork";

afterEach(() => vi.unstubAllGlobals());

describe("the pause between slices of a check", () => {
  it("lets what was queued run, without a timer: a hidden tab holds those back to one a second or a minute", async () => {
    vi.stubGlobal("setTimeout", () => 0);
    let resumed = false;
    const pause = defaultPause().then(() => (resumed = true));
    await Promise.resolve();
    // A real task, not a microtask: input and painting come in between.
    expect(resumed).toBe(false);
    await pause;
    expect(resumed).toBe(true);
  });
});
