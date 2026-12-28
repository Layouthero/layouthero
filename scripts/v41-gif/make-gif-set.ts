// 0.4.3: writes the project file of `images.animated.1`, the set beside v41-export. The document
// starts blank and changes only through validated command batches. The picture is the two-frame
// GIF of the shared cases (`packages/core/src/__fixtures__/gif-cases.json`); its SHA-256 is named
// in `animated_pictures`, and the archive holds the GIF bytes as they are.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v41-gif/make-gif-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-gif-set.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: it proves that later builds keep what an earlier
// one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  computeRequiredFeatures,
  gifInfo,
  packArchive,
  parseId,
  toJson,
  type Node,
  type Operation,
} from "../../packages/core/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v43-gif";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-27T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const cases = JSON.parse(readFileSync(join(ROOT, "packages/core/src/__fixtures__/gif-cases.json"), "utf8")) as { name: string; bytes: string }[];
const gif = Uint8Array.from(Buffer.from(cases.find((c) => c.name === "two-frames")!.bytes, "base64"));
const info = gifInfo(gif);
if (!info) throw new Error("the two-frame case is not a GIF");
const digest = sha(gif);

function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 24, g: 27, b: 42, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-gif"), project_id: parseId("proj-gif"), title: "A moving picture",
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

apply(create(node("frame", "frame", null, [0, 0, 120, 90], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } })));
apply(create(node("pic", "image", "frame", [10, 10, info.width, info.height], { asset_ref: digest })));
apply({ kind: "SetAnimatedPictures", add: [digest] });

const document = store.getDocument();
const packed = await packArchive({
  document,
  assets: { [digest]: gif },
  manifest: { assets: { [digest]: { sha256: digest, mime_type: "image/gif", byte_size: gif.length, dimensions: { width: info.width, height: info.height } } } },
});
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

mkdirSync(OUT, { recursive: true });
const stored = toJson(document);
writeFileSync(join(OUT, "gif.json"), stored);
writeFileSync(join(OUT, "gif.lhproj"), packed.bytes);
const set = {
  files: [{
    name: "gif",
    file: `${SET}/gif.lhproj`,
    origin: "scripts/v41-gif/make-gif-set.ts",
    stored: "gif.json",
    pictures: [],
    features: computeRequiredFeatures(document),
  }],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = ["gif.json", "gif.lhproj"].map((file) => `${sha(new Uint8Array(readFileSync(join(OUT, file))))}  ${SET}/${file}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log("wrote", SET, "features", set.files[0]!.features);
