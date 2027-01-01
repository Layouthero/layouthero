import { describe, expect, it } from "vitest";
import { parseLinkTarget } from "./links";
import cases from "./__fixtures__/links-site-cases.json";

describe("the grammar of a link target", () => {
  it.each(cases as never[])("parses %s", (item: { input: string; ok: boolean; kind?: string; id?: string; error?: string }) => {
    const parsed = parseLinkTarget(item.input);
    if (item.ok) {
      expect(parsed).toMatchObject({ ok: true, kind: item.kind, value: item.input });
      if (item.kind === "page" || item.kind === "node") expect(parsed).toMatchObject({ id: item.id });
    } else {
      expect(parsed).toEqual({ ok: false, error: item.error });
    }
  });

  it("refuses a target that is too long", () => {
    expect(parseLinkTarget(`https://example.com/${"a".repeat(2048)}`)).toEqual({
      ok: false,
      error: "a link can have at most 2048 characters",
    });
  });

  it("refuses a non-string", () => {
    expect(parseLinkTarget(42 as never)).toEqual({ ok: false, error: "a link needs an address" });
  });
});
