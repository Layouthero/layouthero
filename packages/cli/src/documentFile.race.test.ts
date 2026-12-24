// P0-A1: a program that knows nothing of the server's lock writes the file in the last moment before the rename.
import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FORMAT_VERSION, parseId } from "@layouthero/core";
import { DocumentFile } from "./documentFile";

let atRename: ((to: string) => void) | null = null;
vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  return {
    ...real,
    renameSync: (from: string, to: string) => {
      const act = atRename;
      atRename = null;
      act?.(to);
      real.renameSync(from, to);
    },
  };
});

const makeDoc = (title: string) => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title,
    created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "Home", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-race-"));
const file = path.join(dir, "doc.json");
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it("puts the person's text back when it was written between the check and the rename", async () => {
  fs.writeFileSync(file, JSON.stringify(makeDoc("start")), { mode: 0o640 });
  const held = new DocumentFile(file);
  const document = await held.load();
  const mine = JSON.stringify(makeDoc("my own work"));
  atRename = (to) => fs.writeFileSync(to, mine);
  document.manifest.title = "agent";
  expect(() => held.save(document)).toThrow(/DOCUMENT_CHANGED/);
  expect(fs.readFileSync(file, "utf-8")).toBe(mine);
  expect(fs.readdirSync(dir)).toEqual(["doc.json"]);

  // After reading it again the server can save, and the file keeps its access rights.
  const again = await held.load();
  expect(again.manifest.title).toBe("my own work");
  held.save(again);
  expect(fs.statSync(file).mode & 0o777).toBe(0o640);
  // Another server that was killed while saving: refused, never taken over.
  fs.writeFileSync(`${file}.lock`, "");
  expect(() => held.save(again)).toThrow(/DOCUMENT_BUSY/);
});
