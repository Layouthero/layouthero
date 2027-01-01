// Point 9: inspect reports the site and page web fields when a document sets them.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId } from "@layouthero/core";
import { main } from "./index";

let dir: string;
let out: string[];
let errors: string[];
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-site-inspect-")));
  out = [];
  errors = [];
  vi.spyOn(console, "log").mockImplementation((line) => void out.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void errors.push(String(line)));
});
afterEach(() => vi.restoreAllMocks());

it("inspect shows site and pageWeb when they are set, and leaves them out otherwise", async () => {
  const file = path.join(dir, "site.json");
  const doc = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-inspect-site"), project_id: parseId("proj-inspect-site"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      site: { url: "https://example.com", icon: { asset_ref: "a".repeat(64) }, hidden: true },
      pages: [{ id: parseId("p1"), name: "Home", nodes: [], ordered_root_ids: [], web: { path: "index", title: "Kawa", description: "Opis", image: { node_id: "hero" }, hidden: true } }],
      active_branch: null, revision: 2,
    },
    tokens: [], components: [],
  };
  fs.writeFileSync(file, JSON.stringify(doc));
  expect(await main(["inspect", file])).toBe(0);
  expect(errors).toEqual([]);
  const shown = JSON.parse(out.join("\n"));
  expect(shown.site).toEqual({ url: "https://example.com", icon: { asset_ref: "a".repeat(64) }, hidden: true });
  expect(shown.pageWeb).toEqual([{ id: "p1", name: "Home", path: "index", title: "Kawa", description: "Opis", image: { node_id: "hero" }, hidden: true }]);

  const plain = path.join(dir, "plain.json");
  fs.writeFileSync(plain, JSON.stringify({ ...doc, manifest: { ...doc.manifest, site: undefined, pages: [{ id: parseId("p1"), name: "Home", nodes: [], ordered_root_ids: [] }] } }));
  out = [];
  expect(await main(["inspect", plain])).toBe(0);
  const plainShown = JSON.parse(out.join("\n"));
  expect(plainShown.site).toBeUndefined();
  expect(plainShown.pageWeb).toBeUndefined();
});
