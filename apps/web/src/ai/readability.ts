// What is harder to read after a change than before it. The audit of the editor says it, in its own worker: the page never waits.
import * as React from "react";
import type { Document } from "@layouthero/core";
import { issueKey, type QualityIssue, type QualityRuleId } from "@layouthero/quality";
import { WASM_ASSET_PATH } from "../canvas/wasmArtifact.ts";
import { auditMessages, type AuditReply } from "../editor/editAuditProtocol.ts";
import { createAuditWorker, type AuditWorker } from "../editor/useEditAudit.ts";
import { readAppVersion, versionedAssetUrl } from "../offline/version.ts";

const READING_RULES: ReadonlySet<QualityRuleId> = new Set<QualityRuleId>(["CONTRAST_LOW", "TEXT_CLIPPED", "TEXT_OVERLAP"]);
/** A contrast that only moved within its rounding did not get worse. */
const WORSE_BY = 0.1;

/** The findings about reading that a change brought or made worse. What was there before is not its doing. */
export function harderToRead(before: readonly QualityIssue[], after: readonly QualityIssue[], isText: (id: string) => boolean): QualityIssue[] {
  const known = new Map(before.map((issue) => [issueKey(issue), issue]));
  return after.filter((issue) => {
    if (!READING_RULES.has(issue.ruleId)) return false;
    // A picture that leaves its frame is a look, not a text that is cut.
    if (issue.ruleId === "TEXT_CLIPPED" && !(issue.nodeId && isText(issue.nodeId.value))) return false;
    const was = known.get(issueKey(issue));
    return !was || (issue.contrast !== undefined && was.contrast !== undefined && issue.contrast.ratio < was.contrast.ratio - WORSE_BY);
  });
}

/** The findings of each document, one after the other in one worker; null when it stops or cannot run. */
async function audited(documents: readonly Document[], signal: AbortSignal, worker: AuditWorker): Promise<QualityIssue[][] | null> {
  const found: QualityIssue[][] = [];
  worker.postMessage({ type: "init", wasmUrl: versionedAssetUrl(WASM_ASSET_PATH, readAppVersion()) });
  for (const [run, document] of documents.entries()) {
    const reply = await new Promise<AuditReply | null>((resolve) => {
      signal.addEventListener("abort", () => resolve(null), { once: true });
      worker.onmessage = (event) => resolve(event.data);
      worker.onerror = () => resolve(null);
      worker.onmessageerror = () => resolve(null);
      const before = documents[run - 1];
      // The worker keeps a newer revision against an older one, so an older one starts anew.
      const held = before && before.manifest.revision <= document.manifest.revision ? before : null;
      for (const message of auditMessages(held, document, run, undefined)) worker.postMessage(message);
    });
    if (signal.aborted || reply?.type !== "result") return null;
    found.push(reply.issues);
  }
  return found;
}

const NONE: ReadonlyMap<Document, QualityIssue[]> = new Map();

/** For each changed document what got harder to read than in `base`; without an entry while that is not known. */
export function useHarderToRead(base: Document | null, changed: readonly Document[]): ReadonlyMap<Document, QualityIssue[]> {
  const [found, setFound] = React.useState(NONE);
  React.useEffect(() => {
    setFound(NONE);
    if (!base || changed.length === 0 || typeof Worker === "undefined") return;
    const abort = new AbortController();
    let worker: AuditWorker | null = null;
    try {
      worker = createAuditWorker();
      void audited([base, ...changed], abort.signal, worker)
        .then((all) => {
          if (!all || abort.signal.aborted) return;
          const [before, ...after] = all;
          setFound(new Map(changed.map((document, index) => {
            const texts = new Set(document.manifest.pages.flatMap((page) => page.nodes.filter((node) => node.kind === "text").map((node) => node.id.value)));
            return [document, harderToRead(before!, after[index]!, (id) => texts.has(id))];
          })));
        })
        .catch(() => undefined) // Without an audit nothing is claimed, in either direction.
        .finally(() => worker?.terminate());
    } catch {
      worker?.terminate();
    }
    return () => {
      abort.abort();
      worker?.terminate();
    };
  }, [base, changed]);
  return found;
}
