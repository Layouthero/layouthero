import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gifInfo } from "./image";

/** The same deterministic damage both cores apply, so they must agree on every answer. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sources = ((): Uint8Array[] => {
  const cases = JSON.parse(readFileSync(new URL("./__fixtures__/gif-cases.json", import.meta.url), "utf8")) as { name: string; bytes: string }[];
  return ["still", "two-frames", "loop-three"].map((name) => Uint8Array.from(Buffer.from(cases.find((c) => c.name === name)!.bytes, "base64")));
})();

function damaged(i: number): Uint8Array {
  const source = sources[i % sources.length]!;
  const rng = mulberry32(0xc0ffee + i);
  const copy = Uint8Array.from(source);
  switch (i % 3) {
    case 0: // cut
      return copy.subarray(0, Math.floor(rng() * (copy.length + 1)));
    case 1: { // flip a byte
      const at = Math.floor(rng() * copy.length);
      copy[at] = copy[at]! ^ (1 + Math.floor(rng() * 255));
      return copy;
    }
    default: { // change a length byte
      const at = 13 + Math.floor(rng() * Math.max(1, copy.length - 13));
      copy[at] = Math.floor(rng() * 256);
      return copy;
    }
  }
}

describe("gifInfo on damaged GIFs", () => {
  it("never crashes, stays under 50 ms, and gives the shared answer", () => {
    let ok = 0;
    for (let i = 0; i < 2000; i += 1) {
      const bytes = damaged(i);
      const timed = () => {
        const started = performance.now();
        const read = gifInfo(bytes);
        return { read, took: performance.now() - started };
      };
      const { read: info, took } = timed();
      // A busy machine can pause one reading; a file that takes long takes long again.
      if (took >= 50) expect(Math.min(timed().took, timed().took)).toBeLessThan(50);
      if (info) ok += 1;
    }
    // Pinned by the Rust twin (benchmarks/native/core/tests/gif_fuzz.rs): the same damage, the same count.
    expect(ok).toBe(1054);
  });
});
