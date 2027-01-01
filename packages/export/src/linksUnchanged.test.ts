// Point 6: a document without the new link fields exports the same bytes as before, in all four exporters.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDocumentJson } from "@layouthero/core";
import { exportHtml, exportReact, exportReactProject, exportTailwind } from "./index";

interface Expected {
  html: Record<string, string>;
  htmlDiag: number;
  react: Record<string, string>;
  reactDiag: number;
  tailwind: Record<string, string>;
  tailwindDiag: number;
  reactProject: Record<string, string>;
  reactProjectDiag: number;
}

const ROOT = new URL("../../../", import.meta.url);
const baseline = JSON.parse(readFileSync(new URL("./__fixtures__/links-unchanged.json", import.meta.url), "utf8")) as Record<string, Expected>;

const hashes = (files: ReadonlyArray<{ path: string; content: string }>): Record<string, string> =>
  Object.fromEntries(files.map((file) => [file.path, createHash("sha256").update(file.content).digest("hex")]));

describe("point 6: files without the new link fields keep their bytes", () => {
  it("lists the fixtures without a layer link or a new-tab field", () => {
    expect(Object.keys(baseline).length).toBeGreaterThanOrEqual(30);
    for (const path of Object.keys(baseline)) {
      const text = readFileSync(new URL(`packages/core/src/__fixtures__/${path}`, ROOT), "utf8");
      const raw = JSON.parse(text) as { manifest: { pages: Array<{ nodes: Array<{ link?: unknown }> }> }; components?: Array<{ nodes: Array<{ link?: unknown }> }> };
      const nodes = [...raw.manifest.pages.flatMap((page) => page.nodes), ...(raw.components ?? []).flatMap((component) => component.nodes)];
      expect(nodes.filter((node) => node.link !== undefined), path).toEqual([]);
      expect(text, path).not.toMatch(/"link_new_tab"\s*:/);
    }
  });

  it.each(Object.entries(baseline))("%s: HTML, React, Tailwind and the React project are unchanged", (path, expected) => {
    const text = readFileSync(new URL(`packages/core/src/__fixtures__/${path}`, ROOT), "utf8");
    const parsed = parseDocumentJson(text);
    if (!parsed.ok) throw parsed.error;
    const document = parsed.value;

    const html = exportHtml(document, { format: "html" });
    expect(hashes(html.files)).toEqual(expected.html);
    expect(html.diagnostics).toHaveLength(expected.htmlDiag);

    const react = exportReact(document, { format: "react" });
    expect(hashes(react.files)).toEqual(expected.react);
    expect(react.diagnostics).toHaveLength(expected.reactDiag);

    const tailwind = exportTailwind(document);
    expect(hashes(tailwind.files)).toEqual(expected.tailwind);
    expect(tailwind.diagnostics).toHaveLength(expected.tailwindDiag);

    const project = exportReactProject(document);
    expect(hashes(project.files)).toEqual(expected.reactProject);
    expect(project.diagnostics).toHaveLength(expected.reactProjectDiag);
  });
});
