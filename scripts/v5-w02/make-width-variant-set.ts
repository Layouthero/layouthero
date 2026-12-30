// Writes the project file of `components.width-variant.1`, a set beside v4-baseline: the component sets of
// v41-component-sets with a width axis, a range and an instance, changed only through validated command batches.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-w02/make-width-variant-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-width-variant-set.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: it proves that later builds keep what an earlier
// one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DocumentStore, computeRequiredFeatures, fromJson, packArchive, parseId, toJson, type Operation } from "../../packages/core/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v5-width-variant";
const OUT = join(ROOT, SET);
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const store = new DocumentStore({ document: fromJson(readFileSync(join(ROOT, "packages/core/src/__fixtures__/v41-component-sets/states.json"), "utf8")) });
function apply(...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}
apply(
  { kind: "DefineBreakpoint", breakpoint: { id: parseId("bp-large"), name: "Large", min_width: 1200, max_width: null } },
  { kind: "UpdateComponentSet", id: parseId("buttons"), patch: { width_axis: "Size" } },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "width-variant.lhproj": packed.bytes, "width-variant.json": toJson(document) };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "width-variant", file: `${SET}/width-variant.lhproj`, origin: "scripts/v5-w02/make-width-variant-set.ts", stored: "width-variant.json", pictures: [], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(set.files[0]!.features.join(" "));
