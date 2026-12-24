import { describe, expect, test } from "vitest";
import { PF18_CONTRACT, compareBackends } from "./backendParity.ts";

describe("PF18 CPU and GPU parity", () => {
  test("equal buffers match inside the frozen tolerance", () => {
    const rgba = new Uint8Array([255, 0, 0, 128, 0, 0, 0, 255]);
    const gpu = new Uint8Array([250, 0, 0, 128, 0, 0, 0, 255]);
    expect(PF18_CONTRACT.channelTolerance).toBe(32);
    expect(compareBackends({ width: 2, height: 1, rgba }, { width: 2, height: 1, rgba: gpu })).toEqual({
      status: "match",
      maxDelta: 5,
      overTolerance: 0,
    });
  });

  test("a missing backend is not reported as a pixel mismatch", () => {
    const rgba = new Uint8Array([255, 255, 255, 255]);
    const missing = compareBackends({ width: 1, height: 1, rgba }, null);
    expect(missing.status).toBe("unsupported-backend");
    const mismatch = compareBackends(
      { width: 1, height: 1, rgba },
      { width: 1, height: 1, rgba: new Uint8Array([0, 0, 0, 255]) },
    );
    expect(mismatch.status).toBe("mismatch");
    if (mismatch.status === "mismatch") expect(mismatch.maxDelta).toBe(255);
  });
});
