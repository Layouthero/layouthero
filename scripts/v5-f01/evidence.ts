// V5-F01 evidence: the sums of the baseline set before and after a save without changes, and what the
// built command line, MCP server and engine say about a project that needs a later build.
//
// From the repository root, after `pnpm --filter @layouthero/cli build` and `cargo build -p lh-cli`:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f01/evidence.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/evidence.js "$PWD"
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeArchiveBytes,
  encodeArchiveBytes,
  packArchive,
  parseDocumentJson,
  toJson,
  unpackArchiveBytes,
} from "../../packages/core/src/index";

const root = process.argv[2]!;
const set = join(root, "packages/core/src/__fixtures__/v4-baseline");
const out = join(root, "docs/production-plan/evidence/V5-F01");
const sha = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");

const sums = ["# file  before  after  (a save without changes)"];
for (const entry of JSON.parse(readFileSync(join(set, "set.json"), "utf-8")).files) {
  const stored = readFileSync(join(set, entry.stored), "utf-8");
  const read = parseDocumentJson(stored);
  if (!read.ok) throw new Error(`${entry.name}: ${read.error.message}`);
  sums.push(`${entry.stored}  ${sha(stored)}  ${sha(toJson(read.value))}`);

  if (!entry.file.endsWith(".lhproj")) continue;
  const bytes = new Uint8Array(readFileSync(join(root, entry.file)));
  const save = async (input: Uint8Array): Promise<Uint8Array> => {
    const { archive } = await unpackArchiveBytes(input);
    const { document, assets, manifest, brief } = archive!;
    return (await packArchive({ document, assets, manifest, brief })).bytes!;
  };
  const first = await save(bytes);
  const again = sha(first) === sha(bytes) ? "" : `  (second save: ${sha(await save(first)) === sha(first) ? "same as the first" : "differs again"})`;
  sums.push(`${entry.file}  ${sha(bytes)}  ${sha(first)}${again}`);
}
writeFileSync(join(out, "sums.txt"), `${sums.join("\n")}\n`);

const work = realpathSync(mkdtempSync(join(tmpdir(), "lh-v5-f01-")));
const FUTURE = "text.lists.1";
const json = JSON.parse(readFileSync(join(set, "text.json"), "utf-8"));
json.manifest.required_features = [...(json.manifest.required_features ?? []), FUTURE];
writeFileSync(join(work, "future.json"), JSON.stringify(json));
writeFileSync(
  join(work, "future.lhproj"),
  encodeArchiveBytes(
    decodeArchiveBytes(new Uint8Array(readFileSync(join(set, "text.lhproj")))).entries.map((entry) => {
      if (entry.name !== "manifest.json") return entry;
      const manifest = JSON.parse(new TextDecoder().decode(entry.data));
      manifest.required_features.push(FUTURE);
      return { name: entry.name, data: new TextEncoder().encode(JSON.stringify(manifest)) };
    }),
  ),
);

const log: string[] = [];
const plain = (text: string): string => text.split(work).join("<tmp>").split(root).join("<repo>").trimEnd();
function run(label: string, command: string, args: string[], file: string): void {
  const before = sha(readFileSync(join(work, file)));
  const result = spawnSync(command, args, { cwd: work, input: "", encoding: "utf-8", timeout: 60_000 });
  const after = sha(readFileSync(join(work, file)));
  log.push(`$ ${label} ${args.filter((arg) => !arg.endsWith(".mjs")).join(" ")}`, plain(`${result.stdout}${result.stderr}`), `exit ${result.status}; ${file} before ${before} after ${after}`, "");
  if (result.status === 0 || before !== after) throw new Error(`${label} ${args.join(" ")} did not refuse and keep the file`);
}
const cli = join(root, "packages/cli/dist/layouthero.mjs");
for (const file of ["future.lhproj", "future.json"]) {
  for (const args of [["inspect", file], ["audit", file], ["export", file], ["bundle", file, "--out", "bundle"], ["mcp", "serve", "--file", file]]) {
    run("layouthero", process.execPath, [cli, ...args], file);
  }
}
for (const operation of ["inspect", "apply"]) run("lh-cli", join(root, "target/debug/lh-cli"), [operation, "future.json"], "future.json");
writeFileSync(join(out, "refusals.txt"), log.join("\n"));
rmSync(work, { recursive: true, force: true });
console.log(sums.join("\n"));
console.log(log.join("\n"));
