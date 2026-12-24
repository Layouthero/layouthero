import { describe, expect, test } from "vitest";
import { BackgroundEditor, exportDigest } from "./backgroundCompute.ts";

const original = new TextEncoder().encode("revision-4-export-body");

describe("PF23 background export", () => {
  test("selection changes while an export of the original revision is still running", async () => {
    const editor = new BackgroundEditor({ revision: 4, bytes: original }, ["frame-a"]);
    const pending = editor.startExport({ holdMs: 40 });
    const input = editor.noteSelection(["frame-b"]);
    expect(input.responsive).toBe(true);
    expect(input.duringExport).toBe(true);
    expect(editor.selection).toEqual(["frame-b"]);
    editor.editDocument({
      revision: 5,
      bytes: new TextEncoder().encode("revision-5-still-present"),
    });
    const result = await pending;
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.revision).toBe(4);
    expect(result.digest).toBe(exportDigest(original));
    expect(result.byteLength).toBe(original.byteLength);
    expect(editor.snapshot.revision).toBe(5);
    expect(new TextDecoder().decode(editor.snapshot.bytes)).toBe("revision-5-still-present");
    const kinds = editor.trace.map((event) => event.kind);
    expect(kinds.indexOf("input")).toBeGreaterThan(kinds.indexOf("export-started"));
    expect(kinds.indexOf("export-finished")).toBeGreaterThan(kinds.indexOf("input"));
    const inputEvent = editor.trace.find((event) => event.kind === "input");
    const finished = editor.trace.find((event) => event.kind === "export-finished");
    expect(inputEvent && finished && inputEvent.atMs <= finished.atMs).toBe(true);
  });

  test("a crashed worker leaves the document and selection in place", async () => {
    const editor = new BackgroundEditor({ revision: 4, bytes: original }, ["frame-a"]);
    const before = editor.snapshot.bytes.slice();
    const result = await editor.startExport({ fail: true });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.revision).toBe(4);
    expect(result.error).toMatch(/background worker failed/);
    expect(Array.from(result.documentBytes)).toEqual(Array.from(before));
    expect(Array.from(editor.snapshot.bytes)).toEqual(Array.from(before));
    expect(result.selection).toEqual(["frame-a"]);
    expect(editor.selection).toEqual(["frame-a"]);
    expect(editor.exportInFlight).toBe(false);
    expect(editor.trace.some((event) => event.kind === "worker-failed")).toBe(true);
    expect(editor.trace.some((event) => event.kind === "export-finished")).toBe(false);
  });
});
