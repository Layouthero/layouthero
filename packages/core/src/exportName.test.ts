import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/export-name-cases.json";
import { exportNames } from "./exportName";

describe("names of exported files, the case file", () => {
  for (const item of cases.names) {
    it(item.name, () => {
      const named = exportNames();
      expect(item.files.map((file) => named(file))).toStrictEqual(item.expected);
    });
  }

  it("keeps a part under 240 bytes and does not lose the suffix", () => {
    // Three bytes to a letter: 60 of the name and the affixes are past 240 bytes before they are 120 characters.
    const path = exportNames()({ name: "画".repeat(60), prefix: "画".repeat(20), suffix: "@2x", extension: "png", folders: true, fallback: "picture" });
    expect(new TextEncoder().encode(path).length).toBeLessThanOrEqual(240);
    expect(path.endsWith("@2x.png")).toBe(true);
    expect(path.startsWith("画".repeat(20))).toBe(true);
  });

  it("does not name a file that is already there", () => {
    expect(exportNames(["Hero.png", "hero-2.PNG"])({ name: "Hero", extension: "png", folders: true, fallback: "picture" })).toBe("Hero-3.png");
  });

  it("gives no path that leaves the folder or the ZIP, whatever the name, prefix and suffix are", () => {
    const hostile = ["..", ".", "...", "/", "//", "../", "..\\..", "/etc/passwd", "a/../../b", "C:\\x", "~/x", "\u0000", "\u2024\u2024/x", "\uff0e\uff0e/x", " . . ", "-", "\u202Egnp.exe"];
    const named = exportNames();
    for (const name of hostile)
      for (const affix of hostile) {
        const path = named({ name, prefix: affix, suffix: affix, extension: "png", folders: true, fallback: "picture" });
        const parts = path.split("/");
        expect(parts.filter((part) => part === "" || part === "." || part === ".." || part.startsWith(".")), JSON.stringify([name, affix, path])).toEqual([]);
        expect(path, JSON.stringify([name, affix])).not.toMatch(/[\\:\u0000-\u001f\u202a-\u202e]/);
      }
  });
});
