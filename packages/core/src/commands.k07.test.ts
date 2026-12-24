/**
 * K07: the preview/commit diff compares nodes with `sameCanonicalJson` instead of building two
 * canonical strings per node. It must agree with `canonicalJson` equality on every pair.
 */
import { describe, expect, it } from "vitest";
import { canonicalJson } from "./index";
import { sameCanonicalJson } from "./commands";

/** Small deterministic generator so a failing case reproduces. */
function rng(seed: number) {
  let state = seed >>> 0 || 1;
  const next = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state;
  };
  return { below: (n: number) => next() % n, next };
}

type R = ReturnType<typeof rng>;

function randomValue(r: R, depth: number): unknown {
  const pick = r.below(depth > 3 ? 6 : 9);
  switch (pick) {
    case 0: return null;
    case 1: return r.below(3);
    case 2: return ["a", "b", ""][r.below(3)];
    case 3: return r.below(2) === 0;
    case 4: return r.below(2) === 0 ? -0 : 0;
    case 5: return [Number.NaN, Number.POSITIVE_INFINITY, 1.5][r.below(3)];
    case 6: return Array.from({ length: r.below(4) }, () => (r.below(5) === 0 ? undefined : randomValue(r, depth + 1)));
    default: {
      const out: Record<string, unknown> = {};
      for (let i = r.below(4); i > 0; i -= 1) {
        out[["x", "y", "z", "w"][r.below(4)]!] = r.below(6) === 0 ? undefined : randomValue(r, depth + 1);
      }
      return out;
    }
  }
}

function reorder(value: unknown, r: R): unknown {
  if (Array.isArray(value)) return value.map((v) => reorder(v, r));
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, reorder(v, r)] as const);
    if (r.below(2) === 0) entries.reverse();
    return Object.fromEntries(entries);
  }
  return value;
}

function mutate(value: unknown, r: R): unknown {
  if (Array.isArray(value)) {
    if (value.length === 0 || r.below(4) === 0) return [...value, r.below(3)];
    const i = r.below(value.length);
    return value.map((v, j) => (j === i ? mutate(v, r) : v));
  }
  if (typeof value === "object" && value !== null) {
    const keys = Object.keys(value);
    const copy = { ...(value as Record<string, unknown>) };
    if (keys.length === 0 || r.below(4) === 0) copy.added = r.below(3);
    else if (r.below(4) === 0) copy[keys[r.below(keys.length)]!] = undefined;
    else {
      const k = keys[r.below(keys.length)]!;
      copy[k] = mutate(copy[k], r);
    }
    return copy;
  }
  return r.below(2) === 0 ? 7 : value === null ? 0 : null;
}

describe("sameCanonicalJson", () => {
  it("agrees with canonicalJson equality on 20000 generated pairs (equal, reordered, mutated, unrelated)", () => {
    const r = rng(20261221);
    let equal = 0;
    let different = 0;
    for (let i = 0; i < 20000; i += 1) {
      const a = randomValue(r, 0);
      const b = [a, reorder(a, r), mutate(a, r), randomValue(r, 0)][r.below(4)];
      const expected = canonicalJson({ v: a }) === canonicalJson({ v: b });
      expect(sameCanonicalJson({ v: a }, { v: b }), `${canonicalJson({ v: a })} vs ${canonicalJson({ v: b })}`).toBe(expected);
      if (expected) equal += 1;
      else different += 1;
    }
    expect(equal).toBeGreaterThan(2000);
    expect(different).toBeGreaterThan(2000);
  });

  it("ignores key order and undefined-valued keys, and sees any real change", () => {
    expect(sameCanonicalJson({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
    expect(sameCanonicalJson({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameCanonicalJson({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameCanonicalJson({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameCanonicalJson({ a: 1 }, { a: 1, b: 0 })).toBe(false);
    expect(sameCanonicalJson({ a: 0 }, { a: -0 })).toBe(true);
  });
});
