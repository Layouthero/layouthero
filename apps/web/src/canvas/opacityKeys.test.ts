// A110: opacity by the number keys.
import { describe, expect, it } from "vitest";
import { readOpacityKey, TWO_DIGITS_MS } from "./opacityKeys.ts";

describe("number keys as opacity", () => {
  it("one digit is that many tenths, and 0 is all of it", () => {
    for (let digit = 1; digit <= 9; digit += 1) expect(readOpacityKey(null, digit, 0, 5).percent).toBe(digit * 10);
    expect(readOpacityKey(null, 0, 0, 5).percent).toBe(100);
  });

  it("a second digit typed quickly gives the exact percent, in place of the first", () => {
    const first = readOpacityKey(null, 4, 1000, 5);
    const second = readOpacityKey({ ...first.next!, revision: 6 }, 5, 1000 + TWO_DIGITS_MS, 6);
    expect(second).toEqual({ percent: 45, replaces: true, next: null });
    const low = readOpacityKey(null, 0, 0, 5);
    expect(readOpacityKey({ ...low.next!, revision: 6 }, 7, 10, 6).percent).toBe(7);
    expect(readOpacityKey({ ...low.next!, revision: 6 }, 0, 10, 6).percent).toBe(0);
  });

  it("starts anew when the second digit is late or something else was changed in between", () => {
    const first = { ...readOpacityKey(null, 4, 1000, 5).next!, revision: 6 };
    expect(readOpacityKey(first, 5, 1001 + TWO_DIGITS_MS, 6)).toMatchObject({ percent: 50, replaces: false });
    expect(readOpacityKey(first, 5, 1100, 7)).toMatchObject({ percent: 50, replaces: false });
  });
});
