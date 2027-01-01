import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { dispose, instantiate } = vi.hoisted(() => {
  const dispose = vi.fn();
  const instantiate = vi.fn(async () => ({
    outlineStroke: vi.fn(() => ({ ok: true, operations: [], losses: [] })),
    flatten: vi.fn(() => ({ ok: true, operations: [], losses: [] })),
    dispose,
  }));
  return { dispose, instantiate };
});

vi.mock("@layouthero/renderer", () => ({
  instantiateRustWasmHost: instantiate,
}));

vi.mock("./wasmArtifact.ts", () => ({
  loadCanvasWasmBytes: vi.fn(async () => new Uint8Array(8)),
}));

import { planOutline } from "./outlineStroke.ts";

describe("the outline engine host", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    dispose.mockClear();
    instantiate.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps one host for a burst of plans and releases it after a while", async () => {
    const doc = {} as never;
    await expect(planOutline(doc, "n1")).resolves.toMatchObject({ ok: true });
    await expect(planOutline(doc, "n1")).resolves.toMatchObject({ ok: true });
    expect(instantiate).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();
    // The second plan resets the idle time; a minute of quiet releases the host.
    await vi.advanceTimersByTimeAsync(59_000);
    expect(dispose).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(dispose).toHaveBeenCalledTimes(1);
    // The next plan starts a fresh host.
    await expect(planOutline(doc, "n1")).resolves.toMatchObject({ ok: true });
    expect(instantiate).toHaveBeenCalledTimes(2);
  });
});
