// M3-04.02: a user-set token limit for AI calls from this browser, and the tokens counted so far.
// Server-reported counts and estimates are kept apart; an estimate is never shown as a measurement.
// Lives in the per-device preferences object (`aiBudget` field), never in the document.
import * as React from "react";
import { isPageLeaving } from "./aiMemory.ts";
import { PREFERENCES_STORAGE_KEY, readRawObject, safeStorageGet, safeStorageSet } from "../preferences.ts";

export interface AiBudgetState {
  /** Null: no limit. */
  limit: number | null;
  /** Tokens the server reported (input + output). */
  reported: number;
  /** Tokens estimated (about 4 characters each) where the server reported none. */
  estimated: number;
}

const FIELD = "aiBudget";
const EMPTY: AiBudgetState = { limit: null, reported: 0, estimated: 0 };
const listeners = new Set<() => void>();
/** Input estimates of requests that have not settled, so parallel calls cannot overshoot together. */
let inFlight = 0;
let cache: { raw: string | null; state: AiBudgetState } | null = null;

const count = (value: unknown): number => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0);

export function getAiBudget(): AiBudgetState {
  const raw = safeStorageGet(PREFERENCES_STORAGE_KEY);
  if (cache && cache.raw === raw) return cache.state;
  const stored = readRawObject(PREFERENCES_STORAGE_KEY)?.[FIELD] as Partial<AiBudgetState> | undefined;
  cache = {
    raw,
    state: stored
      ? { limit: count(stored.limit) || null, reported: count(stored.reported), estimated: count(stored.estimated) }
      : EMPTY,
  };
  return cache.state;
}

function write(next: AiBudgetState): void {
  const existing = readRawObject(PREFERENCES_STORAGE_KEY) ?? {};
  safeStorageSet(PREFERENCES_STORAGE_KEY, JSON.stringify({ ...existing, [FIELD]: next }));
  cache = null;
  for (const listener of [...listeners]) listener();
}

export function setAiTokenLimit(limit: number | null): void {
  write({ ...getAiBudget(), limit: count(limit) || null });
}

export function resetAiTokenCount(): void {
  write({ ...getAiBudget(), reported: 0, estimated: 0 });
}

/** Counts a request whose result this page never saw (AI05). */
export function bookEstimatedAiTokens(tokens: number): void {
  const current = getAiBudget();
  write({ ...current, estimated: current.estimated + count(tokens) });
}

export interface AiBudgetReservation {
  /** Book what the request used. Call at most once. */
  settle(used: { reported: number } | { estimated: number }): void;
  /** Free the reservation; safe to call after `settle`. */
  release(): void;
}

/** Null when the limit is reached or this request's input estimate alone would exceed it. */
export function reserveAiTokens(inputEstimate: number): AiBudgetReservation | null {
  const { limit, reported, estimated } = getAiBudget();
  const used = reported + estimated + inFlight;
  if (limit !== null && (used >= limit || used + inputEstimate > limit)) return null;
  inFlight += inputEstimate;
  let open = true;
  const release = () => {
    if (!open) return;
    open = false;
    inFlight -= inputEstimate;
  };
  return {
    release,
    settle(spent) {
      release();
      // An interrupted request is counted once, from its journal, by the next page.
      if (isPageLeaving()) return;
      const current = getAiBudget();
      write(
        "reported" in spent
          ? { ...current, reported: current.reported + spent.reported }
          : { ...current, estimated: current.estimated + spent.estimated },
      );
    },
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useAiBudget(): AiBudgetState {
  return React.useSyncExternalStore(subscribe, getAiBudget, () => EMPTY);
}
