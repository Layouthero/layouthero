// Missing fonts over MCP: `missing_fonts` lists them, `replace_fonts` proposes the replacement. A proposal is
// approved and applied like any other, as one step of undo.
import {
  allFamilies,
  facesToRead,
  lettersLacking,
  missingFonts,
  planFontReplacement,
  type DocumentStore,
  type FontChoice,
  type FontLetters,
  type Document,
  type KeptUse,
  type LackingLetters,
} from "@layouthero/core";
import type { McpTool } from "./types";
import { WITHHELD_REFUSAL, withholding } from "./withhold";

/** The character maps of faces; a face whose file is not at hand has none. */
export type FontLettersSource = (faces: readonly string[]) => Promise<(face: string) => FontLetters | undefined>;

function choicesOf(value: unknown): FontChoice[] {
  const list = Array.isArray(value) ? value : [];
  const choices = list.flatMap((entry) => {
    const { from, family } = (entry ?? {}) as Record<string, unknown>;
    return typeof from === "string" && typeof family === "string" ? [{ from, family }] : [];
  });
  if (choices.length === 0 || choices.length !== list.length) throw new Error("replacements needs at least one {from, family}");
  return choices;
}

/** The first ones, then how many more: the brief stays short. */
const some = (items: readonly string[], most: number, separator: string): string =>
  items.length > most ? `${items.slice(0, most).join(separator)} and ${items.length - most} more` : items.join(separator);

/** What the replacement does not do, as the person who approves it reads it. */
function briefOf(changedLayers: number, lacking: readonly LackingLetters[], kept: readonly KeptUse[]): string[] {
  const boxes = [...new Set(lacking.flatMap((entry) => entry.boxes))];
  const stay = [...new Set(kept.map((use) => `${use.name} (${use.reason === "locked" ? "locked" : "default of a property"})`))];
  return [
    `Layers that change: ${changedLayers}.`,
    ...lacking.filter((entry) => entry.missing.length > 0).map((entry) => `${entry.family} lacks: ${some(entry.missing, 30, " ")}.`),
    ...(boxes.length > 0 ? [`Empty boxes, no bundled font has them: ${some(boxes, 30, " ")}.`] : []),
    ...lacking.filter((entry) => entry.unchecked).map((entry) => `The letters of ${entry.family} were not checked.`),
    ...(stay.length > 0 ? [`Stay as they are: ${some(stay, 5, ", ")}.`] : []),
  ];
}

/** `propose` is the registered tool of the server, so that the proposal waits for a person like every other one. */
export function buildFontTools(store: DocumentStore, propose: McpTool, letters: FontLettersSource, options: { includeHidden?: boolean } = {}): McpTool[] {
  return [
    {
      name: "missing_fonts",
      version: "1.0.0",
      description: "List fonts the document names that are neither bundled nor in the project, with where each is used, and the typefaces that can replace them (read-only)",
      inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
      requiredScope: "preview",
      handler: async () => {
        const document = store.getDocument() as Document;
        const withheld = withholding(document, options);
        return { revision: store.getRevision(), missing: missingFonts(withheld.document, withheld.has), typefaces: allFamilies(document.fonts), ...withheld.notice };
      },
    },
    {
      name: "replace_fonts",
      version: "1.0.0",
      description:
        "Propose to replace missing fonts in every layer, text style, range, override, variant and typeface variable. Answers like propose, with the number of layers that change, the places that stay and the letters a new font lacks; tell the person these before they approve",
      inputSchema: {
        type: "object",
        properties: { replacements: { type: "array" }, brief: { type: "string" } },
        required: ["replacements"],
        additionalProperties: false,
      },
      requiredScope: "preview",
      handler: async (args, session) => {
        const choices = choicesOf(args.replacements);
        const document = store.getDocument() as Document;
        const withheld = withholding(document, options);
        // Planned twice: what is said comes from the design as the agent may read it, what is changed from the whole.
        const planned = planFontReplacement(withheld.document, choices, withheld.has);
        if (!planned.ok) throw new Error(planned.error);
        const whole = planFontReplacement(document, choices, withheld.has);
        if (!whole.ok) throw new Error(withheld.refusal(whole.error));
        const { changedLayers, kept, uprightRanges } = planned.plan;
        const operations = withheld.planned(whole.plan.operations);
        if (operations.length === 0) throw new Error("NOTHING_TO_REPLACE: every place that uses it is a locked layer or a property default");
        // The variants of a component are written as a whole list, which may name a layer the agent does not see.
        if (withheld.disguise(operations)) throw new Error(WITHHELD_REFUSAL);
        const lacking = lettersLacking(planned.plan, await letters(facesToRead(planned.plan)));
        // The person who approves reads the brief: what the agent was told stands there too.
        const brief = [
          typeof args.brief === "string" ? args.brief : `Replace missing fonts: ${choices.map((choice) => `${choice.from} → ${choice.family}`).join(", ")}`,
          ...briefOf(changedLayers, lacking, kept),
        ].join(" ");
        const proposal = (await propose.handler({ operations, brief }, session)) as Record<string, unknown>;
        return { ...proposal, changed_layers: changedLayers, kept, upright_ranges: uprightRanges, missing_letters: lacking };
      },
    },
  ];
}
