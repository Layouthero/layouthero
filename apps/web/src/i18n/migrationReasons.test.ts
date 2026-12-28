import { afterEach, describe, expect, it } from "vitest";
import { resetLocaleCacheForTests, setLocale } from "./index.ts";
import { migrationReasonText, type MigrationReason } from "./migrationReasons.ts";

const RAW = "variant axis 'tone' is not defined on component comp-link-9f3";
const CASES: Array<{ code: string; params?: Record<string, string>; field?: string }> = [
  { code: "variant_axis_missing", params: { axis: "state", target: "Link" } },
  { code: "variant_unknown_axis", params: { axis: "state", target: "Link" } },
  { code: "variant_value_missing", params: { axis: "tone", value: "secondary", target: "Link" } },
  { code: "variant_invalid_value", params: { axis: "tone", value: "secondary", target: "Link" } },
  { code: "variant_combination_undefined", params: { target: "Link" } },
  { code: "override_nested_invalid", params: { field: "card-btn-2/label", target: "Link" } },
  { code: "override_value_invalid", params: { field: "label", target: "Link" } },
  { code: "override_path_invalid", params: { field: "placement", target: "Link" } },
  { code: "override_unsupported", params: { field: "showIcon", target: "Link" } },
  { code: "switch_no_source" },
  { code: "switch_slot_content", params: { target: "Link" } },
];

const ENGLISH_CORE_WORDS = ["variant axis", "is not defined on component", "override key", "is not supported by component", "properties or overrides_whitelist", "cannot take the content of the slot", "no component"];

afterEach(() => resetLocaleCacheForTests());

describe("migrationReasonText", () => {
  it.each(CASES)("gives a readable English sentence for $code", (c) => {
    setLocale("en");
    const text = migrationReasonText({ ...c, reason: RAW, field: c.field ?? "variant.tone" } as MigrationReason);
    expect(text).not.toContain(RAW);
    expect(text).not.toContain("comp-link-9f3");
    expect(text.length).toBeGreaterThan(10);
  });

  it.each(CASES)("gives a readable Polish sentence for $code, with no core English", (c) => {
    setLocale("pl");
    const text = migrationReasonText({ ...c, reason: RAW, field: c.field ?? "variant.tone" } as MigrationReason);
    expect(text).not.toContain(RAW);
    expect(text).not.toContain("comp-link-9f3");
    for (const word of ENGLISH_CORE_WORDS) expect(text).not.toContain(word);
    expect(text).not.toMatch(/component|override/i);
  });

  it("names the target and the field in both languages", () => {
    setLocale("en");
    expect(migrationReasonText({ code: "override_unsupported", params: { field: "showIcon", target: "Link" }, reason: RAW })).toContain("Link");
    expect(migrationReasonText({ code: "override_unsupported", params: { field: "showIcon", target: "Link" }, reason: RAW })).toContain("showIcon");
    setLocale("pl");
    expect(migrationReasonText({ code: "override_unsupported", params: { field: "showIcon", target: "Link" }, reason: RAW })).toContain("Link");
    expect(migrationReasonText({ code: "override_unsupported", params: { field: "showIcon", target: "Link" }, reason: RAW })).toContain("showIcon");
  });

  it("gives one general sentence for an unknown code, never the raw text", () => {
    setLocale("en");
    const text = migrationReasonText({ code: "something_new", reason: RAW });
    expect(text).not.toContain(RAW);
    expect(text).not.toContain("comp-link-9f3");
    setLocale("pl");
    const plText = migrationReasonText({ code: "something_new", reason: RAW });
    expect(plText).not.toContain(RAW);
    for (const word of ENGLISH_CORE_WORDS) expect(plText).not.toContain(word);
  });

  it("gives one general sentence when there is no code", () => {
    setLocale("en");
    expect(migrationReasonText({ reason: RAW })).not.toContain(RAW);
  });

  it("uses the slot problem wording when one is given", () => {
    setLocale("en");
    const text = migrationReasonText({
      reason: RAW,
      slot_problem: { why: "noSlot", component: "Link", layers: ["Badge"] },
    });
    expect(text).not.toContain(RAW);
    expect(text).toContain("Link");
  });
});
