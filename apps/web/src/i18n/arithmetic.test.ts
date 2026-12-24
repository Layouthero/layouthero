import { describe, expect, it } from "vitest";
import { parseArithmetic } from "./arithmetic.ts";
import { parseLocaleNumber, type LocaleId } from "./format.ts";

const read = (raw: string, locale: LocaleId = "pl") => {
  const parsed = parseArithmetic(raw, (text) => parseLocaleNumber(text, locale));
  return parsed.ok ? parsed.value : parsed.reason;
};

describe("P2-B-02 a sum in a number field", () => {
  it("counts with the usual order, signs and parentheses", () => {
    for (const [raw, value] of [
      ["10*4+2", 42], ["2+10*4", 42], ["(1440 - 2*24) / 3", 464], ["100/8", 12.5], ["10 - 4 - 3", 3], ["64/4/2", 8],
      ["-5+20", 15], ["3*-2", -6], ["-(4+1)*2", -10], ["((8))", 8], ["100×2", 200], ["10 ÷ 4", 2.5], ["0,1+0,2", 0.3], ["1/3", 0.333333],
    ] as const) expect(read(raw), raw).toBe(value);
  });

  it("keeps the decimal mark of the language, and a plain number as it was", () => {
    expect(read("1,5*2")).toBe(3);
    expect(read("1.5*2", "en")).toBe(3);
    expect(read("12,5")).toBe(12.5);
    expect(read("-12,5")).toBe(-12.5);
    expect(read("+7")).toBe(7);
    expect(read("1 200 + 40")).toBe(1240);
    expect(read("1.234*2")).toBe("ambiguous");
    expect(read("12.5+1")).toBe(read("12.5"));
  });

  it("refuses what is not a sum, and never runs it", () => {
    for (const raw of ["", "10*", "*4", "(3", "3)", "2**3", "4/0", "0/0", "1e3+1", "alert(1)", "a+1", "10%+1", "1;2+3", "()", `${"9+".repeat(200)}1`]) expect(read(raw), raw).toBe("invalid");
  });
});
