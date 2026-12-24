// Brief conflict detection before generation — AI10.
// Detects when a request asks to remove a required CTA that is backed by an
// accepted brief decision. The check is read-only: it cites the requirement
// and decision trace and proposes a compliant variant before any generation
// or document mutation. Without an accepted decision the document is left
// unchanged and the conflict is not enforced.

import type { BriefDocument, BriefRequirement, Document } from "@layouthero/core";
import type { DecisionMemory, IndexedDecision } from "./decision-memory";

const REMOVAL_INTENT_RE =
  /(?:\b(?:remove|delete|drop|hide|eliminate)\b|usu[ńn]|skasuj|wyrzu[cć]|ukryj|pozb[aą]d[źz]\s+si[eę])/iu;
const CTA_INTENT_RE =
  /(?:\b(?:cta|call[\s-]+to[\s-]+action|primary\s+(?:button|action))\b|wezwani[ea]\s+do\s+dzia[łl]ania|g[łl][óo]wn(?:y|ego|ym)?\s+przycisk|przycisk\s+(?:akcji|g[łl][óo]wny))/iu;
const CTA_REQUIREMENT_RE =
  /(?:\b(?:cta|call[\s-]+to[\s-]+action|button|primary\s+action)\b|przycisk|wezwanie\s+do\s+dzia[łl]ania)/iu;

export interface BriefConflictRequirement {
  id: string;
  title: string;
  priority: BriefRequirement["priority"];
  acceptance: string;
  decision_ids: string[];
  action_ids: string[];
  action_texts: string[];
}

export interface BriefDecisionTraceEntry {
  decision_id: string;
  project_revision: number | null;
  scope_targets: string[];
  status: IndexedDecision["status"] | "missing";
  accepted: boolean;
  cited_for_requirement: string;
}

export interface CompliantVariant {
  strategy: "keep_required_cta" | "keep_required_content";
  preserved_requirement_id: string;
  preserved_action_ids: string[];
  description: string;
  proposed_request: string;
  /** The request without the part that goes against the requirement; empty when nothing else was asked. */
  remaining_request: string;
}

export interface BriefConflictCheckInput {
  request: string;
  brief: BriefDocument;
  decisions: DecisionMemory;
  document_id: string;
  /** The design the request is about: names of the brief's linked frames count as names of its screens. */
  document?: Document;
  /**
   * Also hold a "must" requirement no decision in memory backs: the person marked it as mandatory in the
   * brief. Then every kind of requirement counts, not only a call to action.
   */
  enforce_must?: boolean;
}

export interface BriefConflictResult {
  schema: "layouthero.brief-conflict.v1";
  document_id: string;
  request: string;
  decision_available: boolean;
  decision_trace: BriefDecisionTraceEntry[];
  conflict: boolean;
  conflict_kind?: "REMOVES_REQUIRED_REQUIREMENT";
  requirement?: BriefConflictRequirement;
  explanation?: string;
  compliant_variant?: CompliantVariant;
  generation_allowed: boolean;
  reason?: "NO_ACCEPTED_DECISION" | "NO_CTA_REMOVAL" | "NO_MATCHING_REQUIREMENT" | "CONFLICT_DETECTED";
  /** Always empty: conflict review never mutates the document by itself. */
  operations: [];
}

function requirementActions(brief: BriefDocument, requirement: BriefRequirement): string[] {
  return brief.actions
    .filter(
      (action) =>
        action.requirementId === requirement.id || requirement.actionIds.includes(action.id),
    )
    .map((action) => action.action);
}

export function conflictRequirement(brief: BriefDocument, requirement: BriefRequirement): BriefConflictRequirement {
  return {
    id: requirement.id,
    title: requirement.title,
    priority: requirement.priority,
    acceptance: requirement.acceptance,
    decision_ids: requirement.decisionIds,
    action_ids: [...requirement.actionIds],
    action_texts: requirementActions(brief, requirement),
  };
}

const QUOTED_RE = /["„”“«]([^"„”“«»]{2,80})["”“»]/gu;

/** Texts the requirement names: what its actions say and what it quotes. */
export function requirementNames(brief: BriefDocument, requirement: BriefRequirement): string[] {
  const actions = requirementActions(brief, requirement).map((action) => action.split(/\s+[—–-]\s+|:\s/u)[0]!);
  const quoted = [requirement.title, requirement.acceptance].flatMap((text) => [...text.matchAll(QUOTED_RE)].map((match) => match[1]!));
  return [...new Set([...actions, ...quoted].map((name) => name.trim()).filter((name) => name.length >= 2))];
}

/** Only what is removed matters: "remove the shadow from the Start button" keeps the button. */
const CLAUSE_RE = /[^.;,\n]+?(?=[.;,\n]|\s(?:i|oraz|and|ale|but)\s|$)/giu;
const NEGATED_RE = /(?:\bnie|\bnot|n['’]t|\bnever|\bzamiast|\binstead\s+of)\s+$/iu;
const SOURCE_RE = /\s(?:from|in|on|of|with|z|ze|w|we|na|pod|nad|od|przy)\s/iu;

function removedObject(clause: string): string | null {
  const verb = /(?:\b(?:remove|delete|drop|hide|eliminate|get\s+rid\s+of)\b|usu[ńn]\p{L}*|skasuj|wyrzu[cć]|ukryj|schowaj|zlikwiduj|wytnij|pozb[aą]d[źz]\s+si[eę])/iu.exec(clause);
  if (!verb || NEGATED_RE.test(clause.slice(0, verb.index))) return null;
  return clause.slice(verb.index + verb[0].length).split(SOURCE_RE)[0]!.trim();
}

/** The clause of the request that would remove what the requirement asks for. */
function removalClause({ request, brief, document }: BriefConflictCheckInput, requirement: BriefRequirement): string | null {
  const frames = new Map((document?.manifest.pages ?? []).flatMap((page) => page.nodes.map((node) => [node.id.value, node.name] as const)));
  const screens = brief.screens.filter((screen) => screen.requirementId === requirement.id || requirement.screenIds.includes(screen.id));
  const names = [requirement.title, ...requirementNames(brief, requirement), ...screens.flatMap((screen) => [screen.name, (screen.frameId && frames.get(screen.frameId)) || ""])]
    .map((name) => name.trim().toLocaleLowerCase())
    .filter((name) => name.length >= 2);
  const cta = requirementMatchesCta(brief, requirement);
  const named = (object: string) => {
    const words = ` ${object.toLocaleLowerCase().replace(/[^\p{L}\p{N}#]+/gu, " ")} `;
    return names.some((name) => words.includes(` ${name.replace(/[^\p{L}\p{N}#]+/gu, " ").trim()} `));
  };
  return (
    (request.match(CLAUSE_RE) ?? []).find((clause) => {
      const object = removedObject(clause);
      return object !== null && ((cta && CTA_INTENT_RE.test(object)) || named(object));
    }) ?? null
  );
}

function withoutClause(request: string, clause: string): string {
  return request.replace(clause, "").replace(/^[\s.;,]*(?:(?:i|oraz|and|ale|but)\s+)?|(?:\s+(?:i|oraz|and|ale|but))?[\s;,]*$/giu, "").replace(/\s*[,;]\s*(?=[.;,])/gu, "").trim();
}

export function requirementMatchesCta(brief: BriefDocument, requirement: BriefRequirement): boolean {
  const actionTexts = requirementActions(brief, requirement);
  return (
    CTA_REQUIREMENT_RE.test(requirement.title) ||
    CTA_REQUIREMENT_RE.test(requirement.acceptance) ||
    actionTexts.some((text) => CTA_REQUIREMENT_RE.test(text))
  );
}

function acceptedDecisionForRequirement(
  decisions: DecisionMemory,
  documentId: string,
  requirementId: string,
  requirement: BriefRequirement,
): IndexedDecision[] {
  const found = new Map<string, IndexedDecision>();
  for (const decisionId of requirement.decisionIds) {
    if (!decisions.isAccepted(decisionId, documentId)) continue;
    const decision = decisions.getDecision(decisionId);
    if (decision) found.set(decision.id, decision);
  }
  for (const decision of decisions.listAccepted(documentId)) {
    if (decision.scope.requirement_ids?.includes(requirementId)) {
      found.set(decision.id, decision);
    }
  }
  return Array.from(found.values()).sort((a, b) => a.id.localeCompare(b.id));
}

function buildTrace(
  brief: BriefDocument,
  decisions: DecisionMemory,
  documentId: string,
): BriefDecisionTraceEntry[] {
  const trace: BriefDecisionTraceEntry[] = [];
  for (const requirement of brief.requirements) {
    const decisionIds = new Set(requirement.decisionIds);
    for (const decision of decisions.listAccepted(documentId)) {
      if (decision.scope.requirement_ids?.includes(requirement.id)) decisionIds.add(decision.id);
    }
    for (const decisionId of Array.from(decisionIds).sort()) {
      const decision = decisions.getDecision(decisionId);
      const accepted = decisions.isAccepted(decisionId, documentId);
      trace.push({
        decision_id: decisionId,
        project_revision: decision?.project_revision ?? null,
        scope_targets: decision ? [...decision.scope.targets] : [],
        status: decision ? decision.status : "missing",
        accepted,
        cited_for_requirement: requirement.id,
      });
    }
  }
  return trace;
}

/**
 * Check a request against the brief and accepted decisions before generation.
 * Removing a required CTA backed by an accepted decision is flagged with the
 * requirement ID, acceptance text, decision trace and a compliant variant.
 */
export function checkRequestAgainstBrief(input: BriefConflictCheckInput): BriefConflictResult {
  const activeDecisions = input.decisions.listAccepted(input.document_id);
  const trace = buildTrace(input.brief, input.decisions, input.document_id);
  const base = {
    schema: "layouthero.brief-conflict.v1" as const,
    document_id: input.document_id,
    request: input.request,
    decision_trace: trace,
    operations: [] as [],
  };

  if (activeDecisions.length === 0 && !input.enforce_must) {
    return {
      ...base,
      decision_available: false,
      conflict: false,
      generation_allowed: true,
      reason: "NO_ACCEPTED_DECISION",
    };
  }

  const asksRemoval = REMOVAL_INTENT_RE.test(input.request);
  const asksCta = CTA_INTENT_RE.test(input.request);
  if (!input.enforce_must && (!asksRemoval || !asksCta)) {
    return {
      ...base,
      decision_available: true,
      conflict: false,
      generation_allowed: true,
      reason: "NO_CTA_REMOVAL",
    };
  }

  for (const requirement of input.brief.requirements) {
    if (requirement.priority !== "must") continue;
    const clause = removalClause(input, requirement);
    if (input.enforce_must ? clause === null : !requirementMatchesCta(input.brief, requirement)) continue;
    const accepted = acceptedDecisionForRequirement(
      input.decisions,
      input.document_id,
      requirement.id,
      requirement,
    );
    if (accepted.length === 0 && !input.enforce_must) continue;

    const citedDecisions = accepted
      .map((decision) => `${decision.id} (project revision ${decision.project_revision})`)
      .join(", ");
    const cta = requirementMatchesCta(input.brief, requirement);
    const description = !cta
      ? `Keep what requirement ${requirement.id} "${requirement.title}" asks for. Change how it looks or where it is instead of removing it. Acceptance: ${requirement.acceptance}`
      : `Keep the required CTA from requirement ${requirement.id} "${requirement.title}". Do not remove it; change its label or style or add a secondary action instead. Acceptance: ${requirement.acceptance}`;
    const proposedRequest = !cta
      ? `Keep what ${requirement.id} (${requirement.title}) asks for. Change how it looks or where it is instead of removing it.`
      : `Keep the required CTA of requirement ${requirement.id} (${requirement.title}). Change its label or style and add a secondary action instead of removing it.`;
    return {
      ...base,
      decision_available: activeDecisions.length > 0,
      conflict: true,
      conflict_kind: "REMOVES_REQUIRED_REQUIREMENT",
      requirement: conflictRequirement(input.brief, requirement),
      explanation: `Request asks to remove ${cta ? "a CTA" : "required content"}, but requirement ${requirement.id} "${requirement.title}" is a required (must) ${citedDecisions ? `accepted requirement backed by decision(s) ${citedDecisions}` : "requirement of the brief"}. Changing the document this way would contradict requirement ${requirement.id}.`,
      compliant_variant: {
        strategy: cta ? "keep_required_cta" : "keep_required_content",
        preserved_requirement_id: requirement.id,
        preserved_action_ids: [...requirement.actionIds],
        description,
        proposed_request: proposedRequest,
        remaining_request: clause === null ? "" : withoutClause(input.request, clause),
      },
      generation_allowed: false,
      reason: "CONFLICT_DETECTED",
    };
  }

  return {
    ...base,
    decision_available: activeDecisions.length > 0,
    conflict: false,
    generation_allowed: true,
    reason: "NO_MATCHING_REQUIREMENT",
  };
}

export type GuardedGenerationResult<T> =
  | { blocked: true; check: BriefConflictResult }
  | { blocked: false; check: BriefConflictResult; value: T };

/** Run generation only when no brief conflict blocks it. */
export async function guardBriefConflict<T>(
  input: BriefConflictCheckInput,
  generate: () => Promise<T> | T,
): Promise<GuardedGenerationResult<T>> {
  const check = checkRequestAgainstBrief(input);
  if (!check.generation_allowed) {
    return { blocked: true, check };
  }
  const value = await generate();
  return { blocked: false, check, value };
}
