/**
 * PF23 — background computation.
 *
 * Expensive work (an export of a document snapshot) runs on a worker thread.
 * The snapshot is copied and stamped with the revision at start. Selection and
 * later edits stay on the caller thread. A worker crash leaves the document
 * bytes in place.
 */
import { Worker } from "node:worker_threads";

export interface EditorSnapshot {
  revision: number;
  bytes: Uint8Array;
}

export interface BackgroundTraceEvent {
  kind: "export-started" | "input" | "export-finished" | "worker-failed";
  revision: number;
  selection: readonly string[];
  atMs: number;
}

export interface BackgroundExportSuccess {
  ok: true;
  revision: number;
  digest: string;
  byteLength: number;
}

export interface BackgroundExportFailure {
  ok: false;
  revision: number;
  error: string;
  documentBytes: Uint8Array;
  selection: readonly string[];
}

export type BackgroundExportResult = BackgroundExportSuccess | BackgroundExportFailure;

export function exportDigest(bytes: Uint8Array): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < bytes.length; index += 1) {
    hash ^= BigInt(bytes[index] ?? 0);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16);
}

const workerSource = `
const exportDigest = ${exportDigest.toString()};
const { parentPort, workerData } = await import("node:worker_threads");
if (!parentPort || !workerData) {
  throw new Error("background worker started without a port");
}
if (workerData.fail) {
  throw new Error("background worker failed");
}
const started = Date.now();
let digest = "";
const bytes = workerData.bytes;
do {
  digest = exportDigest(bytes);
} while (Date.now() - started < workerData.holdMs);
parentPort.postMessage({
  revision: workerData.revision,
  digest,
  byteLength: bytes.byteLength,
});
`;

export class BackgroundEditor {
  snapshot: EditorSnapshot;
  selection: string[];
  readonly trace: BackgroundTraceEvent[] = [];
  private inFlight = 0;
  private readonly origin = performance.now();

  constructor(snapshot: EditorSnapshot, selection: readonly string[] = []) {
    this.snapshot = {
      revision: snapshot.revision,
      bytes: snapshot.bytes.slice(),
    };
    this.selection = [...selection];
  }

  get exportInFlight(): boolean {
    return this.inFlight > 0;
  }

  /** Input path. Returns immediately and does not wait for an in-flight export. */
  noteSelection(ids: readonly string[]): { responsive: true; duringExport: boolean } {
    const duringExport = this.inFlight > 0;
    this.selection = [...ids];
    this.trace.push({
      kind: "input",
      revision: this.snapshot.revision,
      selection: this.selection,
      atMs: performance.now() - this.origin,
    });
    return { responsive: true, duringExport };
  }

  /** A later edit advances the live revision. An in-flight export keeps its own copy. */
  editDocument(next: EditorSnapshot): void {
    this.snapshot = {
      revision: next.revision,
      bytes: next.bytes.slice(),
    };
  }

  startExport(options?: { fail?: boolean; holdMs?: number }): Promise<BackgroundExportResult> {
    const revision = this.snapshot.revision;
    const bytes = this.snapshot.bytes.slice();
    const selectionAtStart = [...this.selection];
    this.inFlight += 1;
    this.trace.push({
      kind: "export-started",
      revision,
      selection: selectionAtStart,
      atMs: performance.now() - this.origin,
    });
    const worker = new Worker(workerSource, {
      eval: true,
      workerData: {
        revision,
        bytes,
        fail: options?.fail === true,
        holdMs: options?.holdMs ?? 0,
      },
    });
    return new Promise((resolve) => {
      const finish = (result: BackgroundExportResult) => {
        this.inFlight = Math.max(0, this.inFlight - 1);
        resolve(result);
      };
      worker.once("message", (message: { revision: number; digest: string; byteLength: number }) => {
        this.trace.push({
          kind: "export-finished",
          revision: message.revision,
          selection: [...this.selection],
          atMs: performance.now() - this.origin,
        });
        void worker.terminate();
        finish({
          ok: true,
          revision: message.revision,
          digest: message.digest,
          byteLength: message.byteLength,
        });
      });
      worker.once("error", (error: Error) => {
        this.trace.push({
          kind: "worker-failed",
          revision,
          selection: [...this.selection],
          atMs: performance.now() - this.origin,
        });
        finish({
          ok: false,
          revision,
          error: error.message,
          documentBytes: this.snapshot.bytes.slice(),
          selection: [...this.selection],
        });
      });
    });
  }
}
