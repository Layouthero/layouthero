import { describe, expect, it } from "vitest";
import { formatWhen } from "./format.ts";

/** In the time of the machine, as the person reads it. */
const at = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute).toISOString();
const now = new Date(2026, 11, 22, 0, 20);

describe("when a project changed, in the words of a person", () => {
  it("says today and yesterday with the time, also across midnight", () => {
    expect(formatWhen(at(2026, 12, 22, 0, 5), "pl", now)).toBe("dzisiaj, 0:05");
    expect(formatWhen(at(2026, 12, 21, 23, 55), "pl", now)).toBe("wczoraj, 23:55");
    expect(formatWhen(at(2026, 12, 21, 9, 5), "en", now)).toMatch(/^yesterday, 9:05\sAM$/);
  });

  it("says the day, and the year only when it is another one", () => {
    expect(formatWhen(at(2026, 12, 19), "pl", now)).toBe("19 grudnia");
    expect(formatWhen(at(2026, 12, 19), "en", now)).toBe("December 19");
    expect(formatWhen(at(2025, 3, 2), "pl", now)).toBe("2 marca 2025");
  });

  it("gives back a text that is not a date", () => {
    expect(formatWhen("bez daty", "pl", now)).toBe("bez daty");
  });
});
