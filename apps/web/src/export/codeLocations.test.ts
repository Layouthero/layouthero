// D40: the node → generated code convention is checked against real exporter output.
import { describe, expect, it } from "vitest";
import { INSPECT_NODE_IDS, makeInspectDocument } from "../test/exportDocFixture.ts";
import { isCodeFile, locateNodeInFiles, nodeCodeTokens, segmentLine } from "./codeLocations.ts";
import { buildExportBundle } from "./exportBundle.ts";

describe("D40 node → code locations follow the real export output", () => {
  it("finds every layer in the HTML, CSS and React files the download contains", async () => {
    const document = makeInspectDocument();
    const built = await buildExportBundle(document, {});
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const files = built.value.files;
    // One stylesheet for the HTML page, one for the React components.
    expect(files.filter(isCodeFile).map((file) => file.kind).sort()).toEqual(["css", "css", "html", "tsx"]);
    for (const id of INSPECT_NODE_IDS) {
      const matches = locateNodeInFiles(files, id);
      const paths = matches.map((match) => match.path);
      expect(paths.some((path) => path.endsWith(".html")), `${id} in html`).toBe(true);
      expect(paths.some((path) => path.endsWith(".css")), `${id} in css`).toBe(true);
      expect(paths.some((path) => path.endsWith(".tsx")), `${id} in tsx`).toBe(true);
      for (const match of matches) {
        const text = files.find((file) => file.path === match.path)!.text!.split("\n");
        for (const line of match.lines) {
          const tokens = nodeCodeTokens(id);
          expect([...tokens.css, ...tokens.react].some((token) => text[line - 1]!.includes(token))).toBe(true);
        }
      }
    }
  });

  it("does not confuse node-1 with node-10 and reports nothing for an unknown id", () => {
    const file = (kind: "html" | "css" | "tsx", text: string) => ({
      path: `x.${kind}`,
      kind,
      mimeType: "text/plain",
      size: text.length,
      text,
    });
    const files = [
      file("css", ".lh-node-10 {\n}\n.lh-node-1 {\n}"),
      file("html", '<p class="lh-id-node-10 lh-node-10">a</p>'),
      file("tsx", "export const LHnode_10 = 1;\nexport const LHnode_1 = 2;"),
    ];
    expect(locateNodeInFiles(files, "node-1")).toEqual([
      { path: "x.css", lines: [3] },
      { path: "x.tsx", lines: [2] },
    ]);
    expect(locateNodeInFiles(files, "node-10").map((match) => match.path)).toEqual(["x.css", "x.html", "x.tsx"]);
    expect(locateNodeInFiles(files, "does-not-exist")).toEqual([]);
  });

  it("marks only the identifier inside a long generated line", () => {
    const line = '<p class="lh-node lh-id-node-1 lh-node-1">a</p><p class="lh-id-node-10 lh-node-10">b</p>';
    const hits = segmentLine(line, "html", "node-1").filter((segment) => segment.hit).map((segment) => segment.text);
    expect(hits).toEqual(["lh-id-node-1", "lh-node-1"]);
    expect(segmentLine(line, "html", "node-1").map((segment) => segment.text).join("")).toBe(line);
  });
});
