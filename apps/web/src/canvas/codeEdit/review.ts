// E075: the edited text against the document as it is now. The document can change while the text is edited
// (another tab, an agent, undo): only what the person changed is carried over, and a value both changed is asked about.
import type { Document } from "@layouthero/core";
import { readChanges, type CodeText } from "./changes.ts";
import { codeOfFrame, type CodeRefusal, type FrameCode } from "./generate.ts";
import { clashes, keeping, planEdit, type Clash, type Plan } from "./operations.ts";

export type Side = "mine" | "theirs";

export interface Clashing extends Clash {
  /** The layer and the value, so that a choice stays with its clash. */
  id: string;
  layer: string;
}

export type Review =
  | { ok: false; reason: CodeRefusal }
  | { ok: true; plan: Plan; clashes: Clashing[]; unchosen: number };

export function reviewEdit(document: Document, base: FrameCode, edited: CodeText, choices: Readonly<Record<string, Side>>): Review {
  const now = codeOfFrame(document, base.frameId);
  if (!now.ok) return now;
  const mine = readChanges(base, edited);
  const theirs = readChanges(base, { html: now.code.html, css: now.code.css }).changes;
  const nodes = new Map(document.manifest.pages.flatMap((page) => page.nodes.map((node) => [node.id.value, node] as const)));
  const found: Clashing[] = clashes(mine.changes, theirs).flatMap((clash) => {
    const ref = now.code.layers.get(clash.mine.key);
    const node = ref && nodes.get(ref.instanceId ?? ref.id);
    // A locked layer is not changed whatever is chosen, so there is nothing to ask about.
    if (node?.locked) return [];
    const what = clash.mine.kind === "style" ? clash.mine.property : "text";
    return [{ ...clash, id: `${clash.mine.key} ${what}`, layer: node?.name ?? "" }];
  });
  const changes = keeping(mine.changes, found.filter((clash) => choices[clash.id] === "theirs"));
  const plan = planEdit(document, now.code, { ...mine, changes });
  return {
    ok: true,
    // The picture of it is not a newer document than the stored one.
    plan: { ...plan, document: { ...plan.document, manifest: { ...plan.document.manifest, revision: document.manifest.revision } } },
    clashes: found,
    unchosen: found.filter((clash) => choices[clash.id] === undefined).length,
  };
}
