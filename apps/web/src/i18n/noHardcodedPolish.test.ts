// GO02: text shown to a person lives in the catalogs, so English users never meet Polish.
// Lint-style: a Polish diacritic in non-test source outside the catalogs fails, unless the file is
// listed below with the reason the string is not interface text.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const POLISH = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;

/** file → [largest number of such lines, why they are allowed]. Lowering a number is always fine. */
const ALLOWED: Record<string, [number, string]> = {
  "a11y/screenReaderGate.ts": [2, "developer tool, not product UI"],
  "ai/aiContext.ts": [3, "instructions sent to the model"],
  "ai/aiPipeline.ts": [2, "instructions sent to the model"],
  "ai/aiProfiles.ts": [2, "raw messages; the UI translates by error code"],
  "ai/aiSystemPrompt.ts": [12, "instructions sent to the model"],
  "ai/aiTasks.ts": [1, "instructions sent to the model"],
  "ai/exploreDirections.ts": [5, "instructions sent to the model and the stored branch text"],
  "canvas/MultiSelectionInspector.tsx": [1, "comment inside JSX"],
  "canvas/arrangeCommands.ts": [10, "search keywords in both languages"],
  "canvas/componentMatrix.ts": [1, "sample content of the state matrix"],
  "editor/commands.ts": [28, "search keywords in both languages"],
  "i18n/engineMessages.ts": [2, "matches the engine's Polish sentence"],
  "kits/exampleBrief.ts": [26, "content of the plans of the examples, each text next to its English form"],
  "kits/examples.ts": [108, "content of the example documents, each text next to its English form"],
  "kits/starterKits.ts": [9, "content of the starter documents"],
  "product/firstFifteenMinutes.ts": [7, "test script of the 15-minute path, not rendered"],
  "product/routeAcceptance.ts": [4, "developer acceptance data"],
  "product/starterMaterials/catalog.ts": [3, "link lint messages for developers"],
  "product/workspaceFeatureMap.ts": [2, "accessible names probed by tests"],
  "projects/projectList.ts": [1, "search normalisation"],
  "secrets/vault.ts": [1, "typed confirmation word"],
  "storage/documentMove.ts": [28, "technical details, closed by default behind a translated message"],
  "storage/temporaryRepository.ts": [2, "raw messages behind translated error codes"],
};

function files(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "test" || entry.name === "__tests__") continue;
      files(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|\w+-local)\.|fixture/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("GO02 no Polish interface text outside the catalogs", () => {
  it("every Polish line in the sources is a listed, non-interface one", () => {
    const counts: Record<string, number> = {};
    for (const file of files(SRC)) {
      const rel = path.relative(SRC, file);
      if (rel === "i18n/pl.ts" || rel === "i18n/en.ts" || rel.endsWith("messages/pl.ts")) continue;
      const code = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "));
      const lines = code.split("\n").filter((line) => POLISH.test(line.replace(/(^|\s)\/\/.*/, "")));
      if (lines.length > (ALLOWED[rel]?.[0] ?? 0)) counts[rel] = lines.length;
    }
    expect(counts).toEqual({});
  });
});
