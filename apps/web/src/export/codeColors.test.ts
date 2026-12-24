import { describe, expect, it } from "vitest";
import { makeInspectDocument } from "../test/exportDocFixture";
import { DocumentStore, createOwnerActor } from "@layouthero/core";
import type { ProjectStorageSession } from "../storage/index";
import { buildExportBundle } from "./exportBundle";
import { colorLines, type CodeColor } from "./codeColors";
import { isCodeFile } from "./codeLocations";

const colored = (text: string, kind: "html" | "css" | "tsx", color: CodeColor) =>
  colorLines(text, kind).flat().filter((part) => part.color === color).map((part) => part.text);

describe("the colours of the code view", () => {
  it("never change the text: every exported file reads the same, line by line", async () => {
    const commands = new DocumentStore({ document: makeInspectDocument(3), defaultActor: createOwnerActor("owner-1") });
    const session = { listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }) } as unknown as ProjectStorageSession;
    const built = await buildExportBundle(commands.getDocument(), session);
    if (!built.ok) throw new Error("export failed");
    const files = built.value.files.filter(isCodeFile);
    expect(new Set(files.map((file) => file.kind))).toEqual(new Set(["html", "css", "tsx"]));
    for (const file of files) {
      const lines = colorLines(file.text!, file.kind);
      expect(lines.map((line) => line.map((part) => part.text).join(""))).toEqual(file.text!.split("\n"));
      expect(new Set(lines.flat().map((part) => part.color)).size).toBeGreaterThan(2);
    }
    for (const broken of ['<p class="a', "<!-- open", "<style>.a {", "/* open", "`open", "</", "<", ""]) {
      for (const kind of ["html", "css", "tsx"] as const) expect(colorLines(broken, kind).flat().map((part) => part.text).join("")).toBe(broken);
    }
  });

  it("tell a tag, its attributes, the styles inside the page and the text apart", () => {
    const html = '<style>\n.lh-a { width: 12px; }\n</style>\n<p class="lh-a">width: 5 px</p>';
    expect(colored(html, "html", "tag")).toEqual(["<style>", ".lh-a", "</style>", "<p", ">", "</p>"]);
    expect(colored(html, "html", "name")).toEqual(["width", "class"]);
    expect(colored(html, "html", "number")).toEqual(["12px"]);
    expect(colored(html, "html", "string")).toEqual(['"lh-a"']);
    expect(colored("@media (max-width: 768px) {\n  .a { color: #fff; }\n}", "css", "number")).toEqual(["768px", "#fff"]);
    expect(colored('export const A = () => <div className="x" />; // end', "tsx", "word")).toEqual(["export", "const"]);
    expect(colored('export const A = () => <div className="x" />; // end', "tsx", "comment")).toEqual(["// end"]);
  });
});
