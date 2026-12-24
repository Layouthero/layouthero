// gfi-04 acceptance test. FAILS on the current tree and must pass once the issue is fixed.
// Run: pnpm --filter @layouthero/core exec vitest run --root ../.. docs/contributing/acceptance/gfi-04-dtcg-bare-unit.test.ts
import { describe, expect, it } from "vitest";
import { importTokensFromDtcg } from "../../../packages/core/src/dtcg";

describe("gfi-04 DTCG importer rejects bare unit strings without a number", () => {
  it("keeps importing valid px and rem dimensions", () => {
    const res = importTokensFromDtcg({
      space: {
        zero: { $type: "dimension", $value: "0px" },
        sm: { $type: "dimension", $value: "0.5rem" },
        md: { $type: "dimension", $value: "16px" },
      },
    });
    expect(res.errors).toEqual([]);
    expect(res.tokens.map((t) => [t.name, t.value])).toEqual([
      ["space.zero", 0],
      ["space.sm", 8],
      ["space.md", 16],
    ]);
  });

  it.each(["px", "rem", "  px  ", "  rem  "])(
    "rejects bare unit dimension %j",
    (rawValue) => {
      const res = importTokensFromDtcg({
        space: { bad: { $type: "dimension", $value: rawValue } },
      });
      expect(res.tokens, `imported tokens for dimension ${JSON.stringify(rawValue)}`).toEqual([]);
      expect(
        res.warnings.some((w) => w.code === "UNSUPPORTED_DTCG_VALUE" && w.path === "space.bad"),
      ).toBe(true);
      expect(res.warnings.some((w) => w.code === "UNIT_MAPPED")).toBe(false);
    },
  );

  it.each(["px", "rem"])(
    "rejects bare unit typography.letterSpacing %j",
    (letterSpacing) => {
      const res = importTokensFromDtcg({
        type: {
          body: {
            $type: "typography",
            $value: {
              fontFamily: "Inter",
              fontSize: "16px",
              fontWeight: 400,
              lineHeight: "24px",
              letterSpacing,
            },
          },
        },
      });
      expect(res.tokens, `imported tokens for letterSpacing ${JSON.stringify(letterSpacing)}`).toEqual([]);
      expect(
        res.warnings.some((w) => w.code === "UNSUPPORTED_DTCG_VALUE" && w.path === "type.body"),
      ).toBe(true);
    },
  );
});
