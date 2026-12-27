// V5-F05 (0.3.2): a style or a mode that a published library release uses is refused with the release named.
import { afterAll, describe, expect, it } from "vitest";
import { commandErrorText } from "./commandErrors.ts";
import { setLocale } from "./index.ts";

afterAll(() => setLocale("pl"));

describe("what a release uses", () => {
  it.each(["STYLE_IN_USE", "MODE_IN_USE"])("names the release for %s, in English and Polish", (code) => {
    for (const locale of ["en", "pl"] as const) {
      setLocale(locale);
      expect(commandErrorText({ code, details: { release: "1.0.0" } }), locale).toContain("1.0.0");
    }
  });
});
