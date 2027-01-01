// V5-W03 release 3: writes the project file of `site.files.1`, beside v54-search. The document
// starts blank and changes only through validated command batches: custom text files beside pages.
// Run from the repository root:
//
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-w03/make-files-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-files-set.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: it proves later builds keep what an
// earlier one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  computeRequiredFeatures,
  packArchive,
  parseId,
  toJson,
  type Operation,
} from "../../packages/core/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v54-files";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-28T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-files"),
      project_id: parseId("proj-files"),
      title: "Files",
      created_at: WHEN,
      updated_at: WHEN,
      pages: [{ id: parseId("page-1"), name: "Home", nodes: [], ordered_root_ids: [] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  },
});

function apply(...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}

apply(
  { kind: "PutSiteFile", path: "llms.txt", text: "# LayoutHero\nA design tool.\n" },
  { kind: "PutSiteFile", path: ".well-known/security.txt", text: "Contact: mailto:security@example.com\n" },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "files.lhproj": packed.bytes, "files.json": toJson(document) };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "files", file: `${SET}/files.lhproj`, origin: "scripts/v5-w03/make-files-set.ts", stored: "files.json", pictures: [], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => {
  const content = files[name]!;
  const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  return `${sha(bytes)}  ${SET}/${name}`;
});
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
