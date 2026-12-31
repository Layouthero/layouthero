import { CommandError, type SlotProblem, type TokenKind, type TokenScope } from "@layouthero/core";
import type { CommandResult } from "@layouthero/core";
import { translateNow } from "./index.ts";
import type { MessageKey } from "./index.ts";

/**
 * Polish user message for a document command error code (UI layer only: the command service, its
 * error codes and its developer messages are unchanged). The English developer text of a core
 * error is never shown as a notice; unknown codes get one generic Polish sentence.
 */
const COMMAND_ERROR_KEYS: Record<string, MessageKey> = {
  REVISION_CONFLICT: "cmdErr.REVISION_CONFLICT",
  VALIDATION: "cmdErr.VALIDATION",
  NODE_NOT_FOUND: "cmdErr.NODE_NOT_FOUND",
  TOKEN_NOT_FOUND: "cmdErr.TOKEN_NOT_FOUND",
  COMPONENT_NOT_FOUND: "cmdErr.COMPONENT_NOT_FOUND",
  MISSING_SOURCE: "cmdErr.MISSING_SOURCE",
  INVALID_VARIANT: "cmdErr.INVALID_VARIANT",
  INVALID_OVERRIDE: "cmdErr.INVALID_OVERRIDE",
  IDEMPOTENCY_MISMATCH: "cmdErr.IDEMPOTENCY_MISMATCH",
  NOTHING_TO_UNDO: "messages.conflict.nothingUndo",
  NOTHING_TO_REDO: "messages.conflict.nothingRedo",
  FORBIDDEN: "messages.conflict.forbidden",
  LOCKED: "cmdErr.LOCKED",
  SLOT_VIOLATION: "cmdErr.SLOT_VIOLATION",
  INVALID_SWAP: "cmdErr.INVALID_SWAP",
  OVERRIDE_LOCKED: "cmdErr.OVERRIDE_LOCKED",
  FONT_IN_USE: "cmdErr.FONT_IN_USE",
  PUSH_CONFIRM: "cmdErr.PUSH_CONFIRM",
};

/** Why layers do not go into a slot, with their names and what to do. A hidden layer is counted, not named. */
export function slotProblemText(problem: SlotProblem): string {
  if (problem.why === "not_taken") return translateNow("cmdErr.slot.notTaken", { slot: problem.slot, name: problem.name });
  const names = problem.layers.slice(0, 5).map((name) => translateNow("cmdErr.slot.layer", { name }));
  const layers = [
    ...(problem.layers.length > 5 ? [translateNow("cmdErr.slot.more", { names: names.join(", "), count: problem.layers.length - 5 })] : names),
    ...(problem.hidden > 0 ? [translateNow("cmdErr.slot.hidden", { count: problem.hidden })] : []),
  ].join(", ");
  if (problem.why === "full") return translateNow("cmdErr.slot.full", { slot: problem.slot, max: problem.max, layers });
  return problem.slot === undefined
    ? translateNow("cmdErr.slot.none", { component: problem.component, layers })
    : translateNow("cmdErr.slot.noSuch", { component: problem.component, slot: problem.slot, layers });
}

export function commandErrorText(error: { code?: string; details?: unknown; message?: string }): string {
  const details = (error.details ?? {}) as {
    kind?: unknown;
    as?: unknown;
    name?: unknown;
    by?: unknown;
    component?: unknown;
    place?: unknown;
    path?: unknown;
    tokenName?: unknown;
    expectedKinds?: unknown;
    actualKind?: unknown;
    layers?: unknown;
    scope?: unknown;
    allowed?: unknown;
    release?: unknown;
    developerMessage?: unknown;
    push?: unknown;
    detach?: unknown;
    slot_problem?: SlotProblem;
    locked_name?: unknown;
    engine?: unknown;
  };
  // A layer that nobody chose, above or inside the chosen one, is named.
  if (error.code === "LOCKED" && typeof details.locked_name === "string") return translateNow("cmdErr.LOCKED.other", { name: details.locked_name });
  if (error.code === "VALIDATION" && (details.engine === "loading" || details.engine === "failed")) return translateNow(`cmdErr.engine.${details.engine}`);
  if (error.code === "VALIDATION" && details.detach === "too-large") return translateNow("cmdErr.detach.tooLarge");
  // A push refused before anything happens says why, in words.
  if (error.code === "VALIDATION" && typeof details.push === "string" && ["pinned", "source-waiting", "variant-rule", "locked-source", "nothing-to-push", "kept"].includes(details.push)) {
    return translateNow(`cmdErr.push.${details.push}` as MessageKey);
  }
  if (details.slot_problem) return slotProblemText(details.slot_problem);
  // Set refusals name the set, the axis and the value; the person's language says it without
  // the core's "axis '…'" phrasing. A result that has been localized already keeps the core's
  // words in details.developerMessage.
  const developer = (typeof details.developerMessage === "string" ? details.developerMessage : undefined) ?? error.message;
  if (error.code === "VALIDATION" && typeof developer === "string") {
    const rest = /^set '(.*?)': axis '(.*?)' uses the rest value '(.*?)' as a state/.exec(developer);
    if (rest) return translateNow("cmdErr.setRestState", { set: rest[1]!, axis: rest[2]!, value: rest[3]! });
    const twoStates = /^set '(.*?)': axis '(.*?)' uses the value '(.*?)' for two states/.exec(developer);
    if (twoStates) return translateNow("cmdErr.setValueTwoStates", { set: twoStates[1]!, axis: twoStates[2]!, value: twoStates[3]! });
    const twoAxes = /^set '(.*?)': only one axis may have states, but '(.*?)' and '(.*?)' both do/.exec(developer);
    if (twoAxes) return translateNow("cmdErr.setTwoStateAxes", { set: twoAxes[1]!, first: twoAxes[2]!, second: twoAxes[3]! });
    const noWidthAxis = /^set '(.*?)': the width axis '(.*?)' is not an axis of the set/.exec(developer);
    if (noWidthAxis) return translateNow("cmdErr.setWidthAxisMissing", { set: noWidthAxis[1]!, axis: noWidthAxis[2]! });
    const widthStates = /^set '(.*?)': the axis '(.*?)' has states and cannot follow the width/.exec(developer);
    if (widthStates) return translateNow("cmdErr.setWidthAxisStates", { set: widthStates[1]!, axis: widthStates[2]! });
  }
  // Token errors name what is wrong: the alias chain, or the field and the token that does not fit it.
  if (Array.isArray(details.path)) {
    return translateNow("cmdErr.tokenCycle", { path: details.path.join(" → ") });
  }
  if (Array.isArray(details.expectedKinds)) {
    return translateNow(details.expectedKinds.length > 1 ? "cmdErr.tokenKinds" : "cmdErr.tokenKind", {
      token: String(details.tokenName),
      actual: tokenKind(details.actualKind),
      expected: details.expectedKinds.map(tokenKind).join(", "),
    });
  }
  // A published release is never changed, so what it uses cannot be deleted at all.
  if ((error.code === "STYLE_IN_USE" || error.code === "MODE_IN_USE") && typeof details.release === "string") {
    return translateNow(error.code === "STYLE_IN_USE" ? "cmdErr.styleInRelease" : "cmdErr.modeInRelease", { release: details.release });
  }
  if (error.code === "TOKEN_IN_USE" && Array.isArray(details.layers)) {
    const layers = details.layers.slice(0, 5).join(", ");
    return translateNow("cmdErr.tokenInUse", { token: String(details.tokenName), layers: details.layers.length > 5 ? `${layers}…` : layers });
  }
  if (error.code === "TOKEN_OUT_OF_SCOPE" && Array.isArray(details.allowed)) {
    const scope = (name: unknown) => translateNow(`library.scope.${name as TokenScope}`);
    return translateNow("cmdErr.tokenOutOfScope", { token: String(details.tokenName), scope: scope(details.scope), allowed: details.allowed.map(scope).join(", ") });
  }
  // A mask, or a part of a boolean shape, cannot go without the layer that needs it.
  if (details.kind === "layer-in-use" && typeof details.name === "string" && typeof details.by === "string") {
    return translateNow(details.as === "mask" ? "cmdErr.layerIsMask" : "cmdErr.layerIsPart", { name: details.name, by: details.by });
  }
  // A component another one names, or holds inside itself, is refused with the place named.
  if (details.kind === "component-named" && typeof details.component === "string" && typeof details.place === "string") {
    return translateNow("cmdErr.componentNamed", { component: details.component, place: details.place });
  }
  if (details.kind === "component-inside" && typeof details.component === "string" && typeof details.place === "string") {
    return translateNow("cmdErr.componentInside", { component: details.component, place: details.place });
  }
  return translateNow(COMMAND_ERROR_KEYS[error.code ?? ""] ?? "cmdErr.unknown");
}

const TOKEN_KINDS: readonly TokenKind["kind"][] = ["color", "typography", "spacing", "radius", "number", "text", "boolean", "shadow", "font_family", "font_weight", "text_case"];

/** Kind of a token in words; what is not a kind of today stays as it is. */
function tokenKind(kind: unknown): string {
  return TOKEN_KINDS.some((known) => known === kind) ? translateNow(`library.kind.${kind as TokenKind["kind"]}`) : String(kind);
}

/** Generic Polish sentence for a thrown value or an error without a known code (the raw text is for a disclosure only). */
export function unexpectedErrorText(): string {
  return translateNow("projects.err.wystapilNieoczekiwanyBlad");
}

/**
 * Command results as the UI receives them: the same `ok`/`code`/`details`, with the message in Polish.
 * The developer message is kept in `details.developerMessage` for a technical disclosure.
 */
export function localizeCommandResult<T>(result: CommandResult<T>): CommandResult<T> {
  if (result.ok) return result;
  const { code, message, details } = result.error;
  const localized = new CommandError(code, commandErrorText({ code, details, message }), {
    developerMessage: message,
    ...(details && typeof details === "object" ? (details as object) : {}),
  });
  return { ok: false, error: localized };
}

const PROPOSAL_ERROR_KEYS: Record<string, MessageKey> = {
  EMPTY_OPERATIONS: "propErr.EMPTY_OPERATIONS",
  OPERATIONS_EXCEED_LIMIT: "propErr.OPERATIONS_EXCEED_LIMIT",
  INVALID_OPERATION: "propErr.INVALID_OPERATION",
  PROPOSAL_NOT_FOUND: "propErr.PROPOSAL_NOT_FOUND",
  PROPOSAL_ALREADY_APPLIED: "propErr.PROPOSAL_ALREADY_APPLIED",
  PROPOSAL_NOT_DRAFT: "propErr.PROPOSAL_NOT_DRAFT",
  PROPOSAL_NOT_APPLIED: "propErr.PROPOSAL_NOT_APPLIED",
  STALE_CONFLICT: "propErr.STALE_CONFLICT",
};

/** Polish text for a proposal-engine error code; document command codes fall through to `commandErrorText`. */
export function proposalErrorText(error: { code?: string }): string {
  const key = PROPOSAL_ERROR_KEYS[error.code ?? ""];
  return key ? translateNow(key) : commandErrorText(error);
}
