/** After assessment no. 5: a change that makes a text hard to read says so beside its picture, on the real audit and engine. */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { parseId, type Document } from "@layouthero/core";
import type { QualityIssue } from "@layouthero/quality";
import type { RustRenderer } from "@layouthero/renderer";
import { inProcessWorker, setup } from "../editor/editAudit.fixture.tsx";
import type { AuditWorker } from "../editor/useEditAudit.ts";
import { AiRenderDiff } from "./AiRenderDiff.tsx";
import { onlyChangedFrames } from "./changedFrames.ts";
import { harderToRead } from "./readability.ts";

const made: Array<ReturnType<typeof inProcessWorker>> = [];
vi.mock("../editor/useEditAudit.ts", async (original) => ({
  ...(await original<typeof import("../editor/useEditAudit.ts")>()),
  createAuditWorker: (): AuditWorker => {
    const worker = inProcessWorker();
    made.push(worker);
    return worker;
  },
}));

const renderer = {
  projectShapes: (_document: unknown, width: number, height: number) => ({ width, height, png: new Uint8Array([1]), nodes: [] }),
  dispose: () => {},
} as unknown as RustRenderer;
const loadRenderer = async () => renderer;

const change = (document: Document, id: string, patch: object): Document => {
  const next = structuredClone(document);
  Object.assign(next.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!, patch);
  next.manifest.revision += 1;
  return next;
};
const show = (before: Document, after: Document, onShowLayer?: (id: string) => (() => void) | undefined) =>
  render(<AiRenderDiff before={before} after={after} pageIds={["home"]} loadRenderer={loadRenderer} {...(onShowLayer ? { onShowLayer } : {})} />);

beforeEach(() => vi.stubGlobal("Worker", class {}));
afterEach(() => {
  cleanup();
  made.length = 0;
  vi.unstubAllGlobals();
});

describe("what is harder to read after a change", () => {
  it("names the texts that lost their contrast, not the one that had none before, and leads to them", async () => {
    const before = setup().store.getSnapshot() as Document;
    const shown: string[] = [];
    // Dark ink on a strong blue: the two texts of the first frame. "faint" on the other frame was faint already.
    show(before, change(before, "hero", { paint: { kind: "solid", r: 30, g: 60, b: 160, a: 255 } }), (id) => (id === "header" ? () => shown.push(id) : undefined));
    const note = await screen.findByTestId("ai-reading", {}, { timeout: 20_000 });
    expect(note).toHaveTextContent("Po tej zmianie trudniej czytać: 2");
    const rows = within(note).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([expect.stringMatching(/^descriptionkontrast/), expect.stringMatching(/^headerkontrast \d(,\d)?:1 \(min\. 4,5:1\)$/)]);
    // A layer that is not on the open page has a name and no way to it.
    expect(within(rows[0]!).queryByRole("button")).toBeNull();
    fireEvent.click(within(rows[1]!).getByRole("button", { name: "header" }));
    expect(shown).toEqual(["header"]);
    expect(made).toHaveLength(1);
    await waitFor(() => expect(made[0]!.terminated).toBe(true));
  }, 30_000);

  it("says when a longer text is cut by its frame, and nothing for a change that reads as well as before", async () => {
    const before = setup().store.getSnapshot() as Document;
    const long = change(before, "description", { text: { characters: "One sentence that goes on. ".repeat(40), font_size: 16, font_id: "inter-regular-4.0" }, size_mode: ["fixed", "hug"] });
    const view = show(before, long);
    const note = await screen.findByTestId("ai-reading", {}, { timeout: 20_000 });
    expect(note).toHaveTextContent("descriptiontekst wychodzi poza ramkę");

    view.unmount();
    show(before, change(before, "hero", { paint: { kind: "solid", r: 240, g: 240, b: 240, a: 255 } }));
    await waitFor(() => expect(made.at(-1)!.terminated).toBe(true), { timeout: 20_000 });
    expect(screen.queryByTestId("ai-reading")).toBeNull();
  }, 40_000);

  it("counts a contrast that got worse, but not a picture that leaves its frame", () => {
    const evidence = { revision: 1, snapshotHash: "x" };
    const low = (ratio: number): QualityIssue => ({ ruleId: "CONTRAST_LOW", severity: "warning", nodeId: parseId("a"), message: `Text contrast ratio ${ratio}`, contrast: { foreground: "#000000", background: "#111111", ratio, threshold: 4.5 }, evidence });
    const cut = (id: string): QualityIssue => ({ ruleId: "TEXT_CLIPPED", severity: "warning", nodeId: parseId(id), message: "cut", evidence });
    const isText = (id: string) => id === "a";
    expect(harderToRead([low(3)], [low(1.5)], isText)).toHaveLength(1);
    expect(harderToRead([low(3)], [low(2.95)], isText)).toEqual([]);
    expect(harderToRead([], [cut("a"), cut("picture")], isText).map((issue) => issue.nodeId?.value)).toEqual(["a"]);
  });
});

describe("only the frames a change touched", () => {
  it("are the same frames, at the corner, in every version; a changed token shows everything", () => {
    const base = setup().store.getSnapshot() as Document;
    const one = change(base, "faint", { name: "fainter" });
    const two = change(base, "other", { geometry: { x: 700, y: 40, width: 390, height: 200, rotation: 0 } });
    const cut = onlyChangedFrames([base, one, two], "home", new Set(["faint", "other"]));
    expect(cut.map((document) => document.manifest.pages[0]!.nodes.map((node) => node.id.value))).toEqual([["other", "faint"], ["other", "faint"], ["other", "faint"]]);
    expect(cut.map((document) => document.manifest.pages[0]!.nodes[0]!.geometry.x)).toEqual([0, 0, 100]);
    const token = { ...one, tokens: [{ id: parseId("t"), name: "ink", type: "color", value: { r: 0, g: 0, b: 0, a: 255 } }] } as unknown as Document;
    expect(onlyChangedFrames([base, token], "home", new Set(["faint"]))).toEqual([base, token]);
  });
});
