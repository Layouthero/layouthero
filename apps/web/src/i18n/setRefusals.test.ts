// V5-F06 (0.3.8): the set refusals of the core reach a person in their language,
// with the names, without the core's "axis '…'" phrasing.
import { afterAll, describe, expect, it } from "vitest";
import { commandErrorText } from "./commandErrors.ts";
import { setLocale } from "./index.ts";

afterAll(() => setLocale("pl"));

const refusals = [
  {
    message: "set 'Button': axis 'State' uses the rest value 'Hover' as a state; the default variant stands on the rest value, so a state may not use it",
    names: ["Button", "State", "Hover"],
  },
  {
    message: "set 'Button': axis 'State' uses the value 'Hover' for two states",
    names: ["Button", "State", "Hover"],
  },
  {
    message: "set 'Button': only one axis may have states, but 'State' and 'Tone' both do",
    names: ["Button", "State", "Tone"],
  },
] as const;

describe("set refusals in the person's language", () => {
  it.each(refusals)("$message", (refusal) => {
    for (const locale of ["en", "pl"] as const) {
      setLocale(locale);
      const text = commandErrorText({ code: "VALIDATION", message: refusal.message });
      expect(text, locale).not.toBe(refusal.message);
      expect(text, locale).not.toMatch(/axis '/);
      for (const name of refusal.names) expect(text, `${locale} ${name}`).toContain(name);
    }
  });

  it("finds the refusal in developerMessage once a result is localized", () => {
    setLocale("en");
    expect(commandErrorText({
      code: "VALIDATION",
      message: "This change can't be made. Check the values and try again.",
      details: { developerMessage: "set 'Button': axis 'State' uses the rest value 'Hover' as a state; the default variant stands on the rest value, so a state may not use it" },
    })).toContain("Hover");
  });

  it("reads the names when the set, the axis and the value have apostrophes", () => {
    const apostropheRefusals = [
      "set 'Tom's button': axis 'Stat'e' uses the rest value 'Ho'ver' as a state; the default variant stands on the rest value, so a state may not use it",
      "set 'Tom's button': axis 'Stat'e' uses the value 'Ho'ver' for two states",
      "set 'Tom's button': only one axis may have states, but 'Stat'e' and 'To'ne' both do",
    ];
    for (const locale of ["en", "pl"] as const) {
      setLocale(locale);
      for (const message of apostropheRefusals) {
        const text = commandErrorText({ code: "VALIDATION", message });
        expect(text, `${locale} ${message}`).not.toBe(message);
        expect(text, `${locale} ${message}`).not.toMatch(/axis '/);
        for (const name of ["Tom's button", "Stat'e", "Ho'ver", "To'ne"]) {
          if (message.includes(`'${name}'`)) expect(text, `${locale} ${name}`).toContain(name);
        }
      }
    }
  });

  it("says what to do when the first variant is taken away onto a look", () => {
    setLocale("en");
    expect(commandErrorText({ code: "VALIDATION", message: "set 'Button': axis 'State' uses the rest value 'Hover' as a state; the default variant stands on the rest value, so a state may not use it" })).toContain("Take that look away first.");
    setLocale("pl");
    expect(commandErrorText({ code: "VALIDATION", message: "set 'Button': axis 'State' uses the rest value 'Hover' as a state; the default variant stands on the rest value, so a state may not use it" })).toContain("Najpierw zabierz mu ten wygląd.");
  });

  it("leaves other validation refusals generic", () => {
    setLocale("en");
    expect(commandErrorText({ code: "VALIDATION", message: "set 'Button' needs a name" })).toContain("can't be made");
  });
});
