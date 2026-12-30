// Every document the project keeps for its tests: the kits, and whatever in the fixtures of both cores is one.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { unpackArchiveBytes, validateStrict, type Document } from "@layouthero/core";
import { ALL_KITS } from "../../kits/starterKits.ts";

const ROOTS = ["../../../../../packages/core/src/__fixtures__", "../../../../../benchmarks/native/core/fixtures", "../../../../../benchmarks/native/adapter/fixtures"];

function files(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = `${folder}/${name}`;
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** Every object in `value` that is a whole document. */
function documents(value: unknown, out: Document[]): void {
  if (!value || typeof value !== "object") return;
  const manifest = (value as { manifest?: { pages?: unknown } }).manifest;
  if (manifest && Array.isArray(manifest.pages)) {
    const checked = validateStrict(value as Document);
    if (checked.ok) out.push(checked.value);
    return;
  }
  for (const item of Object.values(value)) documents(item, out);
}

export async function projectDocuments(): Promise<{ name: string; document: Document }[]> {
  const out: { name: string; document: Document }[] = ALL_KITS.map((kit) => ({ name: kit.id, document: kit.document }));
  for (const root of ROOTS) {
    for (const path of files(fileURLToPath(new URL(root, import.meta.url)))) {
      const found: Document[] = [];
      if (path.endsWith(".json")) documents(JSON.parse(readFileSync(path, "utf8")), found);
      else if (path.endsWith(".lhproj")) {
        const read = await unpackArchiveBytes(new Uint8Array(readFileSync(path))).catch(() => null);
        if (read?.ok) documents(read.archive?.document, found);
      }
      found.forEach((document, at) => out.push({ name: `${path.split("/").slice(-2).join("/")}#${at}`, document }));
    }
  }
  return out;
}
