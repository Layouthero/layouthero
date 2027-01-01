// V5-W03 release 1: writes the project file of `links.site.1`, beside v41-structure. The document
// starts blank and changes only through validated command batches: a layer link to a page, a layer
// link to a layer, a run link to a page, and a run link in a new tab. Run from the repository root:
//
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-w03/make-links-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-links-set.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: it proves later builds keep what an
// earlier one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  computeRequiredFeatures,
  defaultOverrideKeys,
  packArchive,
  parseId,
  toJson,
  type Node,
  type Operation,
} from "../../packages/core/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v54-links";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-26T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;

type Box = [number, number, number, number];
function node(id: string, kind: Node["kind"], parent: string | null, box: Box, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: WHITE, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });
const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-links"), project_id: parseId("proj-links"), title: "Links",
      created_at: WHEN, updated_at: WHEN, pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  },
});
function apply(...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}

apply(
  { kind: "CreatePage", id: parseId("page-2"), name: "Page 2" },
  create(node("home", "frame", null, [0, 0, 360, 480])),
  create(node("heading", "text", "home", [16, 8, 328, 40], {
    paint: INK,
    text: { characters: "Welcome", font_id: "inter-regular-4.0", font_size: 28 },
  })),
  create(node("docs", "text", "home", [16, 64, 328, 24], {
    paint: INK,
    text: {
      characters: "Read the docs and the guide", font_id: "inter-regular-4.0", font_size: 16,
      runs: [
        { start: 5, end: 9, link: "page:page-2" },
        { start: 15, end: 20, link: "https://example.com/guide", link_new_tab: true },
      ],
    },
  })),
  create(node("menu", "frame", "home", [16, 104, 200, 32], { link: { to: "node:heading" } })),
  create(node("home-link", "frame", "home", [16, 152, 200, 32], { link: { to: "page:page-2" } })),
  {
    kind: "CreateComponent",
    component: {
      id: parseId("card-component"), name: "Card", root_node_id: parseId("card"),
      nodes: [node("card", "frame", null, [0, 0, 160, 80], { link: { to: "page:page-1" } })],
      overrides_whitelist: defaultOverrideKeys([node("card", "frame", null, [0, 0, 160, 80])], "card"),
    },
  },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "links.lhproj": packed.bytes, "links.json": toJson(document) };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "links", file: `${SET}/links.lhproj`, origin: "scripts/v5-w03/make-links-set.ts", stored: "links.json", pictures: [], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "));
