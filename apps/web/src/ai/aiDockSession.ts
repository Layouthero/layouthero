// What the assistant of Design holds: the command, the running request and the answer. It lives longer than the panel,
// the open page and Design itself: the open project holds it, so neither another page nor a visit to Review or Plan
// stops a request or loses the command and the choices.
// One request owns the session at a time; what an earlier one still delivers is dropped.
import * as React from "react";
import type { Document, Operation } from "@layouthero/core";
import { ProposalEngine, type Proposal } from "@layouthero/proposal";
import type { BackoffWait } from "@layouthero/provider";
import type { AiContextSummary } from "./aiContext.ts";
import type { AiFailure, AiRunStage } from "./aiPipeline.ts";
import type { KeptText } from "./aiTextGuard.ts";

/** What a run asked for; a retry sends the same command and selection again. */
export interface AiDockRequest {
  brief: string;
  selection: readonly string[];
  /** The task this request belongs to, when it is another attempt. */
  taskId?: string;
  /** The person agreed to send a request again whose fate is unknown. */
  acceptUnknown?: boolean;
  /** The person chose what to send after a conflict with the brief. */
  acceptBriefConflict?: boolean;
  /** Runs with the profile of the earlier attempt instead of the active one. */
  profileId?: string;
}

export type AiDockPhase =
  | { kind: "idle" }
  | { kind: "running"; request: AiDockRequest }
  | { kind: "proposal"; request: AiDockRequest; proposal: Proposal; base: Document; summary: string; keptTexts: KeptText[]; context: AiContextSummary; taskId: string; left: readonly number[] }
  | { kind: "applied"; proposal: Proposal; before: Document; revision: number; taskId: string; count: number; undone?: boolean }
  | { kind: "failed"; failure: AiFailure; runId: string; request: AiDockRequest }
  | { kind: "info"; text: string };

export interface AiDockState {
  /** The panel is open. A new page opens it again. */
  open: boolean;
  brief: string;
  phase: AiDockPhase;
  stage: AiRunStage;
  backoff: BackoffWait | null;
  applyError: string | null;
  /** What was said about the proposal, with the version of the document it is true for. */
  note: { text: string; revision: number } | null;
}

/** What a request may do while it owns the session. Nothing of it arrives after another one began or it was stopped. */
export interface AiDockOwner {
  signal: AbortSignal;
  set(patch: Partial<AiDockState>): void;
}

export class AiDockSession {
  readonly engine = new ProposalEngine();
  private state: AiDockState = { open: false, brief: "", phase: { kind: "idle" }, stage: "connecting", backoff: null, applyError: null, note: null };
  private owner: AbortController | null = null;
  private readonly listeners = new Set<() => void>();

  readonly snapshot = (): AiDockState => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly set = (patch: Partial<AiDockState>): void => {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  };

  /** Runs one request, or nothing while another one runs: two presses in a row send one request. */
  async start(request: AiDockRequest, work: (owner: AiDockOwner) => Promise<Partial<AiDockState>>): Promise<void> {
    if (this.owner) return;
    const owner = new AbortController();
    this.owner = owner;
    const set = (patch: Partial<AiDockState>) => {
      if (this.owner === owner) this.set(patch);
    };
    set({ phase: { kind: "running", request }, stage: "connecting", backoff: null, applyError: null, note: null });
    let end: Partial<AiDockState>;
    try {
      end = await work({ signal: owner.signal, set });
    } catch (cause) {
      end = { phase: { kind: "failed", failure: { kind: "provider_error", message: cause instanceof Error ? cause.message : String(cause) }, runId: "", request } };
    }
    if (this.owner !== owner) return;
    this.owner = null;
    this.set({ ...end, backoff: null });
  }

  /** Ends the request with a word about it. */
  readonly cancel = (): void => this.owner?.abort();

  readonly show = (open: boolean): void => {
    if (!open) this.leave();
    this.set({ open });
  };

  /** The panel closed or the project was left: a request ends with it, and the panel says so when it is seen again. */
  readonly leave = (): void => {
    this.owner?.abort();
    this.owner = null;
    const { phase } = this.state;
    if (phase.kind === "running") this.set({ phase: { kind: "failed", failure: { kind: "cancelled", message: "Cancelled.", params: { why: "left" } }, runId: "", request: phase.request }, backoff: null });
  };
}

/** What the panel of a project shows when the project is opened again in this tab. */
const left = new Map<string, Partial<AiDockState>>();

/** The session of a project that has just been opened, with the command and the ended request of its last visit. */
export function openAiDockSession(projectId: string): AiDockSession {
  const session = new AiDockSession();
  session.set(left.get(projectId) ?? {});
  return session;
}

/** The project closes: its request ends. A saved answer belongs to the stored design, so "Unfinished AI runs" offers it. */
export function closeAiDockSession(projectId: string, session: AiDockSession): void {
  session.leave();
  const { open, brief, phase } = session.snapshot();
  left.set(projectId, { open, brief, phase: phase.kind === "failed" ? phase : { kind: "idle" } });
}

export function useAiDockState(session: AiDockSession): AiDockState {
  return React.useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
}

/** Whether the panel is open, without drawing the editor again for every other change of the session. */
export function useAiDockOpen(session: AiDockSession): boolean {
  const open = () => session.snapshot().open;
  return React.useSyncExternalStore(session.subscribe, open, open);
}

/** The session of a project: the one its holder gives, or one of its own that ends with the component. */
export function useAiDockSession(projectId: string | undefined, given?: AiDockSession): AiDockSession {
  const [held, setHeld] = React.useState(() => ({ projectId, session: new AiDockSession() }));
  const own = held.projectId === projectId ? held : { projectId, session: new AiDockSession() };
  if (own !== held) setHeld(own);
  React.useEffect(() => own.session.leave, [own.session]);
  return given ?? own.session;
}

/** What the commands of an edit become on their way into the document, such as a group that takes its content with it. */
export type FitOperations = (document: Document, operations: readonly Operation[]) => readonly Operation[];
