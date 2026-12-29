// The new names a regular expression gives, worked out away from the page and stopped after two seconds.
import * as React from "react";
import type { RenameName, RenameRule } from "@layouthero/core";
import type { RegexAnswers } from "./renameRegexAnswers.ts";

export const PATTERN_TIME_MS = 2_000;
/** How long the worker may take to arrive: its file can come over a slow network. */
export const WORKER_LOAD_MS = 20_000;

export interface RegexEvents {
  /** The worker has to arrive first; the time of the expression counts from `started`. */
  loading: () => void;
  started: () => void;
  /** It did not arrive, or broke. */
  failed: () => void;
}

/** Starts the work. The returned function stops it. */
export type RegexRunner = (rule: RenameRule, names: string[], done: (result: RegexAnswers | "slow") => void, events: RegexEvents) => () => void;

export const runInWorker: RegexRunner = (rule, names, done, { loading, started, failed }) => {
  loading();
  let worker: Worker;
  try {
    worker = new Worker(new URL("./renameRegex.worker.ts", import.meta.url), { type: "module" });
  } catch {
    failed();
    return () => {};
  }
  worker.onmessage = (event: MessageEvent<RegexAnswers | "slow" | "ready">) => {
    if (event.data !== "ready") return done(event.data);
    started();
    worker.postMessage({ rule, names });
  };
  worker.onerror = (event) => {
    event.preventDefault();
    failed();
  };
  return () => worker.terminate();
};

export type RegexNames = { state: "running" } | { state: "slow" } | { state: "failed" } | { state: "done"; name: RenameName };

/** `rule` null: nothing to run. Answers only for the rule and names it was asked last. */
export function useRegexNames(rule: RenameRule | null, names: string[], run: RegexRunner = runInWorker): RegexNames {
  const key = React.useMemo(() => (rule ? JSON.stringify([rule, names]) : ""), [rule, names]);
  const [answer, setAnswer] = React.useState<{ key: string; result: RegexNames }>({ key: "", result: { state: "running" } });
  React.useEffect(() => {
    if (!key) return;
    const [asked, sources] = JSON.parse(key) as [RenameRule, string[]];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop: (() => void) | undefined;
    const finish = (result: RegexNames) => {
      clearTimeout(timer);
      stop?.();
      setAnswer({ key, result });
    };
    const limit = (ms: number, state: "slow" | "failed") => {
      clearTimeout(timer);
      timer = setTimeout(() => finish({ state }), ms);
    };
    limit(PATTERN_TIME_MS, "slow");
    stop = run(
      asked,
      sources,
      (result) => {
        if (result === "slow") return finish({ state: "slow" });
        const found = new Map(sources.map((source, index) => [source, result.names[index]!]));
        const nothing = new Set(sources.filter((_, index) => result.nothing[index]));
        const name: RenameName = (source) => found.get(source) ?? source;
        name.matchesOnlyNothing = (source) => nothing.has(source);
        finish({ state: "done", name });
      },
      {
        loading: () => limit(WORKER_LOAD_MS, "failed"),
        started: () => limit(PATTERN_TIME_MS, "slow"),
        failed: () => finish({ state: "failed" }),
      },
    );
    return () => {
      clearTimeout(timer);
      stop?.();
    };
  }, [key, run]);
  return answer.key === key ? answer.result : { state: "running" };
}
