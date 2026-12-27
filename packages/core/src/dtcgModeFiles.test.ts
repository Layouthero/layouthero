// V5-F05 (0.3.2): several design-token JSON files read as the modes of one collection.
import { describe, expect, it } from "vitest";
import { importDtcgModeFiles } from "./index";

const color = (value: string) => ({ $type: "color", $value: value });
const file = (tokens: Record<string, unknown>) => JSON.stringify(tokens);
const files = [
  { mode: "Aster", text: file({ ink: color("#000000"), link: color("{ink}"), paper: color("#ffffff"), gap: { $type: "dimension", $value: "8px" } }) },
  { mode: "Birch", text: file({ ink: color("#330000"), link: color("{ink}"), paper: color("#ffffff"), extra: color("#112233"), gap: { $type: "number", $value: 8 } }) },
  { mode: "night", text: file({ paper: color("#000000") }) },
];
const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });

describe("design-token files as the modes of one collection", () => {
  const back = importDtcgModeFiles(files, { collection: "Brand", dark: "night" });
  const token = (name: string) => back.tokens.find((item) => item.name === name)!;

  it("gives one token per name, with a value where a mode differs", () => {
    expect(back.errors).toEqual([]);
    expect(back.collections).toEqual([{ id: { value: "col-brand" }, name: "Brand", modes: [{ id: "mode-aster", name: "Aster" }, { id: "mode-birch", name: "Birch" }] }]);
    expect(token("ink")).toMatchObject({ value: rgb(0, 0, 0), collection: { value: "col-brand" }, mode_values: { "mode-birch": { value: rgb(51, 0, 0) } } });
    // The same reference in both files.
    expect(token("link")).toMatchObject({ alias: token("ink").id });
    expect(token("link").mode_values).toBeUndefined();
  });

  it("makes the file named as dark the dark theme value", () => {
    expect(token("paper")).toMatchObject({ value: rgb(255, 255, 255), modes: { dark: rgb(0, 0, 0) } });
    expect(token("paper").mode_values).toBeUndefined();
  });

  it("says what a file cannot add", () => {
    expect(token("extra").value).toEqual(rgb(17, 34, 51));
    expect(back.warnings.map((warning) => [warning.code, warning.path])).toEqual(
      expect.arrayContaining([["ONLY_IN_A_MODE", "extra"], ["KIND_DIFFERS", "gap"]]),
    );
  });

  it("names the file that cannot be read, and writes nothing", () => {
    const broken = importDtcgModeFiles([files[0]!, { mode: "Birch", text: "{" }], { collection: "Brand" });
    expect(broken.tokens).toEqual([]);
    expect(broken.errors).toEqual([{ code: "INVALID_FORMAT", message: "Birch: the file is not JSON" }]);
  });
});

describe("design-token files named as light and dark", () => {
  const named = (mode: string, gap: string) => ({ mode, text: file({ gap: { $type: "dimension", $value: gap } }) });

  it("reads the two without a file for a mode", () => {
    const back = importDtcgModeFiles([{ mode: "day", text: file({ ink: color("#000000") }) }, { mode: "night", text: file({ ink: color("#ffffff") }) }], { collection: "Brand", light: "day", dark: "night" });
    expect(back.errors).toEqual([]);
    expect(back.collections).toEqual([{ id: { value: "col-brand" }, name: "Brand" }]);
    expect(back.tokens).toEqual([expect.objectContaining({ name: "ink", value: rgb(0, 0, 0), modes: { dark: rgb(255, 255, 255) }, collection: { value: "col-brand" } })]);
  });

  it("says that the value of the default mode gave way to that of the light file", () => {
    const back = importDtcgModeFiles([named("day", "2px"), named("Roomy", "16px"), named("Tight", "4px")], { collection: "Gaps", light: "day" });
    expect(back.tokens[0]).toMatchObject({ value: 2, mode_values: { "mode-tight": { value: 4 } } });
    expect(back.warnings.map((warning) => [warning.code, warning.path])).toEqual([["LIGHT_OVER_MODE", "gap"]]);
    expect(back.warnings[0]!.message).toContain("Roomy");
  });
});
