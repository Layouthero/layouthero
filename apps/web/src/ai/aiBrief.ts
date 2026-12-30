// The project's brief as the AI screens need it: read from the project, never written here. AI10: a request or
// a result that goes against a "must" requirement is named before anything is sent or applied.
import * as React from "react";
import { isBriefDocument, isUntouchedStarterBrief, type BriefDocument, type Document, type Operation } from "@layouthero/core";
import { evaluateDocumentStateCoverage } from "@layouthero/quality";
import { ProposalEngine } from "@layouthero/proposal";
import { checkRequestAgainstBrief, checkResultAgainstBrief, keepBriefCompliant, type BriefConflictRequirement, type BriefResultConflict } from "@layouthero/task-composer";
import type { StorageResult, StoredBriefRecord } from "../storage/index.ts";
import type { AiFailure } from "./aiPipeline.ts";
import { decisionMemoryOf } from "./aiDecisions.ts";

export type BriefLoader = (() => Promise<StorageResult<StoredBriefRecord | null>>) | undefined;

/** Null when the project has no brief of its own, or one this version cannot read. */
export async function readAiBrief(load: BriefLoader): Promise<BriefDocument | null> {
  const stored = await load?.().catch(() => null);
  if (!stored?.ok || !isBriefDocument(stored.value?.brief)) return null;
  // Nobody wrote the generated sample brief, so it asks for nothing.
  return isUntouchedStarterBrief(stored.value.brief) ? null : stored.value.brief;
}

/** Undefined while the brief is being read. */
export function useAiBrief(load: BriefLoader): BriefDocument | null | undefined {
  const [brief, setBrief] = React.useState<BriefDocument | null | undefined>(load ? undefined : null);
  const loadRef = React.useRef(load);
  React.useEffect(() => {
    let cancelled = false;
    void readAiBrief(loadRef.current).then((read) => {
      if (!cancelled) setBrief(read);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return brief;
}

/** Why a request was stopped: the requirement, the decisions behind it and what else the command asks for. */
export interface AiBriefConflict {
  requirement: BriefConflictRequirement;
  decisionTexts: string[];
  remaining: string;
}

export async function requestBriefConflict(load: BriefLoader, request: string, document: Document): Promise<AiBriefConflict | null> {
  const brief = await readAiBrief(load);
  if (!brief) return null;
  const { project_id, document_id } = document.manifest;
  const decisions = decisionMemoryOf(project_id.value);
  const check = checkRequestAgainstBrief({ request, brief, document, decisions, document_id: document_id.value, enforce_must: true });
  if (!check.requirement) return null;
  const { requirement } = check;
  return {
    requirement,
    decisionTexts: check.decision_trace.flatMap((entry) => {
      if (!entry.accepted || entry.cited_for_requirement !== requirement.id) return [];
      const text = decisions.getDecision(entry.decision_id)?.decision;
      return text ? [text] : [];
    }),
    remaining: check.compliant_variant?.remaining_request ?? "",
  };
}

export function briefConflictFailure(conflict: AiBriefConflict): AiFailure {
  const { id, title } = conflict.requirement;
  return { kind: "brief_conflict", message: `BRIEF_CONFLICT: ${id}`, params: { title }, briefConflict: conflict };
}

function resultBriefConflicts(brief: BriefDocument | null | undefined, before: Document, after: Document): BriefResultConflict[] {
  if (!brief) return [];
  return checkResultAgainstBrief({ brief, before, after, coveredStates: (document) => new Set(evaluateDocumentStateCoverage(brief, document).implementedStateIds) });
}

export interface AiBriefVerdict {
  conflicts: BriefResultConflict[];
  accepted: boolean;
  setAccepted: (accepted: boolean) => void;
  /** Not to be applied yet: the brief is still being read, or a conflict waits for the person. */
  blocked: boolean;
  /** The operations of the proposal that keep every requirement; null when there is no conflict or none is left. */
  compliant: Operation[] | null;
}

const previewer = new ProposalEngine();

/** What a proposal would do to the brief's "must" requirements. `id` names the proposal: a new one needs a new decision. */
export function useAiBriefVerdict(
  brief: BriefDocument | null | undefined,
  proposal: { id: string; base: Document; after: Document; operations: readonly Operation[] } | null,
): AiBriefVerdict {
  const [acceptedId, setAcceptedId] = React.useState<string | null>(null);
  const { id, base, after, operations } = proposal ?? {};
  const conflicts = React.useMemo(() => (base && after ? resultBriefConflicts(brief, base, after) : []), [brief, base, after]);
  const compliant = React.useMemo(() => {
    if (conflicts.length === 0 || !base || !operations) return null;
    const preview = (part: Operation[]) => {
      const made = previewer.previewOperations(base, part);
      return made.ok ? made.value.document : null;
    };
    return keepBriefCompliant(operations, preview, (result) => resultBriefConflicts(brief, base, result));
  }, [brief, base, conflicts, operations]);
  const accepted = id !== undefined && acceptedId === id;
  return { conflicts, accepted, setAccepted: (value) => setAcceptedId(value ? id! : null), blocked: brief === undefined || (conflicts.length > 0 && !accepted), compliant };
}

/** A brief loader for a project session, stable between renders. */
export function useSessionBriefLoader(session: { loadBrief?: NonNullable<BriefLoader> }): BriefLoader {
  return React.useMemo(() => (typeof session.loadBrief === "function" ? () => session.loadBrief!() : undefined), [session]);
}
