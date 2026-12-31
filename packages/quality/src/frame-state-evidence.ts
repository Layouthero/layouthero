// Which brief states does the real document cover? (M6-03.01)
// A state counts as implemented only with evidence found in the document itself:
//  - the screen's frame exists                      -> the default state (the frame is the design)
//  - a layer inside that frame names the state      -> that state (layer name or text matches)
//  - a sibling top-level frame named "<frame> <state>" (e.g. "Cart – Empty") -> that state
// Nothing is toggled by hand and nothing is inferred from the brief alone. The result feeds
// `evaluateStateCoverage` (coverage.ts) as `implementedStateIds`.
import type { BriefDocument, BriefStateException, Document, Node } from "@layouthero/core";
import { evaluateStateCoverage, type StateCoverageReport } from "./coverage";

export interface StateEvidence {
  kind: "frame" | "layer";
  nodeId: string;
  /** Layer name that proved the state (the frame name for the default state). */
  name: string;
}

export interface FrameStateEntry {
  stateId: string;
  stateName: string;
  critical: boolean;
  required: boolean;
  covered: boolean;
  evidence: StateEvidence | null;
  /**
   * Declared exception (`brief.stateExceptions`). Shown beside the state with its reason; it never
   * sets `covered` and never changes any total. Null when the state has none.
   */
  exception: BriefStateException | null;
}

export interface FrameStateCoverage {
  screenId: string;
  screenName: string;
  /** Linked frame ID, or null when the screen has no frame. */
  frameId: string | null;
  /** The linked frame is present in the document. */
  frameExists: boolean;
  frameName: string | null;
  states: FrameStateEntry[];
  requiredTotal: number;
  requiredCovered: number;
}

export interface DocumentStateCoverage {
  implementedStateIds: string[];
  frames: FrameStateCoverage[];
  report: StateCoverageReport;
  /** Exceptions whose state is still uncovered, reported separately from coverage. */
  exceptions: BriefStateException[];
}

/** Lower-case, diacritics stripped, so "Pusto" and "pusto" and "Błąd" / "blad" compare equal. */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function tokens(value: string): string[] {
  return normalize(value)
    // What is neither a letter, a digit nor a mark on one, in any script.
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean);
}

/** Keys that identify a state: the ID suffix (`screen-1:empty` -> `empty`) and the state name. */
function stateKeys(stateId: string, stateName: string): string[][] {
  const suffix = stateId.includes(":") ? stateId.slice(stateId.lastIndexOf(":") + 1) : stateId;
  return [tokens(suffix), tokens(stateName)].filter((key) => key.length > 0);
}

/** True when `haystack` contains the key tokens as a contiguous run. */
function containsRun(haystack: string[], key: string[]): boolean {
  if (key.length === 0 || key.length > haystack.length) return false;
  for (let start = 0; start + key.length <= haystack.length; start += 1) {
    if (key.every((token, offset) => haystack[start + offset] === token)) return true;
  }
  return false;
}

/** Whether `words` name the state besides repeating the name of the screen's frame, which may hold the same word. */
function names(words: string[], key: string[], frame: string[]): boolean {
  if (frame.length <= key.length || !containsRun(frame, key)) return containsRun(words, key);
  const rest = [...words];
  for (let at = 0; at + frame.length <= rest.length; at += 1) {
    if (frame.every((word, offset) => rest[at + offset] === word)) rest.splice(at--, frame.length);
  }
  return containsRun(rest, key);
}

function descendantsOf(frameId: string, byId: Map<string, Node>): Node[] {
  const out: Node[] = [];
  const stack = [...(byId.get(frameId)?.children ?? [])];
  const seen = new Set<string>([frameId]);
  while (stack.length > 0) {
    const id = stack.pop()!.value;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = byId.get(id);
    if (!node) continue;
    out.push(node);
    for (const child of node.children) stack.push(child);
  }
  return out.sort((a, b) => a.id.value.localeCompare(b.id.value));
}

export function evaluateDocumentStateCoverage(brief: BriefDocument, document: Document): DocumentStateCoverage {
  const byId = new Map<string, Node>();
  for (const page of document.manifest.pages) for (const node of page.nodes) byId.set(node.id.value, node);

  const topLevelFrames = Array.from(byId.values()).filter((node) => node.kind === "frame" && node.parent_id === null);
  // The words of each screen's own frame: what is named after a longer one belongs to that screen.
  const screenFrames = brief.screens.flatMap((screen) => {
    const node = screen.frameId ? byId.get(screen.frameId) : undefined;
    return node?.kind === "frame" ? [{ id: node.id.value, words: tokens(node.name) }] : [];
  });
  const implemented = new Set<string>();
  const frames: FrameStateCoverage[] = [];
  const exceptionByState = new Map((brief.stateExceptions ?? []).map((entry) => [entry.stateId, entry]));
  for (const screen of brief.screens) {
    const frame = screen.frameId ? byId.get(screen.frameId) : undefined;
    const frameExists = frame !== undefined && frame.kind === "frame";
    const layers = frameExists ? descendantsOf(frame!.id.value, byId) : [];
    const frameNameTokens = frameExists ? tokens(frame!.name) : [];
    const siblingFrames = frameExists
      ? topLevelFrames.filter((other) => other.id.value !== frame!.id.value && containsRun(tokens(other.name), frameNameTokens))
      : [];
    const layerTokens = layers.map((node) => ({
      node,
      tokens: [tokens(node.name), ...(node.text ? [tokens(node.text.characters)] : [])],
    }));
    const states: FrameStateEntry[] = screen.states.map((state) => {
      let evidence: StateEvidence | null = null;
      if (frameExists) {
        const keys = stateKeys(state.id, state.name);
        const isDefault = keys.some((key) => key.length === 1 && key[0] === "default");
        const hit = layerTokens.find(({ tokens: candidates }) =>
          candidates.some((candidate) => keys.some((key) => names(candidate, key, frameNameTokens))),
        );
        const sibling = hit
          ? undefined
          : siblingFrames.find((other) => {
              const words = tokens(other.name);
              const elsewhere = screenFrames.some(
                (held) => held.id !== frame!.id.value && held.words.length > frameNameTokens.length && containsRun(held.words, frameNameTokens) && containsRun(words, held.words),
              );
              // Another screen's frame, or one named after it, counts only when it says this frame and the state.
              return keys.some((key) => (elsewhere ? words.join(" ") === [...frameNameTokens, ...key].join(" ") : names(words, key, frameNameTokens)));
            });
        if (hit) evidence = { kind: "layer", nodeId: hit.node.id.value, name: hit.node.name };
        else if (sibling) evidence = { kind: "frame", nodeId: sibling.id.value, name: sibling.name };
        else if (isDefault) evidence = { kind: "frame", nodeId: frame!.id.value, name: frame!.name };
      }
      if (evidence) implemented.add(state.id);
      return {
        stateId: state.id,
        stateName: state.name,
        critical: state.critical,
        required: state.required,
        covered: evidence !== null,
        evidence,
        exception: exceptionByState.get(state.id) ?? null,
      };
    });
    const required = states.filter((state) => state.required);
    frames.push({
      screenId: screen.id,
      screenName: screen.name,
      frameId: screen.frameId,
      frameExists,
      frameName: frameExists ? frame!.name : null,
      states,
      requiredTotal: required.length,
      requiredCovered: required.filter((state) => state.covered).length,
    });
  }

  const implementedStateIds = Array.from(implemented).sort();
  const report = evaluateStateCoverage(brief, { implementedStateIds });
  const exceptions = frames.flatMap((frame) =>
    frame.states.filter((state) => !state.covered && state.exception).map((state) => state.exception!),
  );
  return { implementedStateIds, frames, report, exceptions };
}
