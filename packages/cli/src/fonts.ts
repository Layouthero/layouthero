// `layouthero fonts`: the fonts a design names that nothing here can draw, and their replacement.
import {
  DocumentStore,
  allFamilies,
  bundledFace,
  createOwnerActor,
  facesToRead,
  fontLetters,
  lettersLacking,
  missingFonts,
  parseProjectFace,
  planFontReplacement,
  type Document,
  type FontChoice,
  type FontPlan,
  type KeptUse,
  type LackingLetters,
} from "@layouthero/core";
import type { FontLettersSource } from "@layouthero/mcp";
import type { ApprovalTerminal } from "./approvals";
import { many } from "./args";
import { safeText } from "./changePreview";
import { readValidDesign } from "./designFile";
import { DocumentFile } from "./documentFile";

/** The font files of the engine by the id of their face; null without an engine that gives them. */
export type BundledFiles = (ids: readonly string[]) => Promise<Map<string, Uint8Array> | null>;

/** The letters of a project font come from the project file, those of a bundled face from the engine. */
export const letterSource = (assets: () => Record<string, Uint8Array>, bundled: BundledFiles): FontLettersSource =>
  async (faces) => {
    const files = await bundled(faces.filter((face) => bundledFace(face)));
    return (face) => {
      const project = parseProjectFace(face);
      const bytes = project ? assets()[project.sha256] : files?.get(face);
      return bytes ? fontLetters(bytes) : undefined;
    };
  };

export async function runFontsMissing(args: string[], print: (line: string) => void): Promise<boolean> {
  const file = args[0];
  if (!file) throw new Error("fonts missing requires <design>");
  const { document } = await readValidDesign(file);
  const missing = missingFonts(document);
  print(JSON.stringify({ missing, typefaces: allFamilies(document.fonts) }, null, 2));
  return missing.length === 0;
}

function choicesOf(args: string[]): FontChoice[] {
  const choices = many(args, "--replace").map((pair) => {
    const at = pair.lastIndexOf("=");
    if (at <= 0 || at === pair.length - 1) throw new Error('--replace needs "<missing name>=<typeface>"');
    return { from: pair.slice(0, at), family: pair.slice(at + 1) };
  });
  if (choices.length === 0) throw new Error('fonts replace requires --replace "<missing name>=<typeface>"');
  return choices;
}

const REASONS: Record<KeptUse["reason"], string> = {
  locked: "the layer is locked",
  property_default: "no command changes the default of a component property",
};

/** What a person reads before the file is written. */
function summary(choices: FontChoice[], plan: FontPlan, lacking: LackingLetters[]): string[] {
  const layers = plan.changedLayers === 1 ? "1 layer of the pages is" : `${plan.changedLayers} layers of the pages are`;
  return [
    ...choices.map((choice) => `Replace ${safeText(choice.from)} with ${safeText(choice.family)}`),
    `${layers} drawn with another font; line breaks and heights can change.`,
    ...plan.kept.map((use) => `Stays: ${safeText(use.name)} keeps ${safeText(use.from)}: ${REASONS[use.reason]}.`),
    ...lacking.map((entry) => {
      const family = safeText(entry.family);
      if (entry.unchecked) return `The letters of ${family} were not checked: set LAYOUTHERO_ENGINE_WASM=<lh_adapter.wasm>, or pass --engine.`;
      const boxes = entry.boxes.length > 0 ? ` Empty boxes, as no bundled font has them: ${safeText(entry.boxes.join(" "))}.` : " A bundled font draws them.";
      return `${family} lacks: ${safeText(entry.missing.join(" "))}.${boxes}`;
    }),
    ...(plan.uprightRanges > 0 ? [`Parts of texts that ask for an italic the new font does not have, so they are upright: ${plan.uprightRanges}.`] : []),
  ];
}

/** True when every use of the chosen names was replaced. */
export async function runFontsReplace(args: string[], terminal: ApprovalTerminal, bundled: BundledFiles): Promise<boolean> {
  const path = args[0];
  if (!path || path.startsWith("--")) throw new Error("fonts replace requires <design>");
  const choices = choicesOf(args);
  const { assets = {} } = await readValidDesign(path);
  const file = new DocumentFile(path);
  const document = await file.load();
  const planned = planFontReplacement(document as Document, choices);
  if (!planned.ok) throw new Error(planned.error);
  const { plan } = planned;
  const lacking = lettersLacking(plan, await letterSource(() => assets, bundled)(facesToRead(plan)));
  for (const line of summary(choices, plan, lacking)) terminal.print(line);
  if (plan.operations.length === 0) {
    terminal.print("Nothing to replace. The file was not changed.");
    return plan.kept.length === 0;
  }
  if (!args.includes("--yes")) {
    if (!terminal.interactive) throw new Error("NOT_INTERACTIVE: add --yes to write without being asked; nothing was changed");
    if ((await terminal.ask('Type "yes" to write the file: ')).trim() !== "yes") {
      terminal.print("Nothing was changed.");
      return false;
    }
  }
  const store = new DocumentStore({ document: document as Document, defaultActor: createOwnerActor("owner-1") });
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
  if (!applied.ok) throw new Error(applied.error.message);
  file.save(store.getDocument() as Document);
  terminal.print(`Written: ${safeText(path)}`);
  return plan.kept.length === 0;
}
