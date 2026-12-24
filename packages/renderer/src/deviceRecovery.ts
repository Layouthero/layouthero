/**
 * PF17 — GPU device loss.
 *
 * The last document revision, selection and pixel buffer stay on the session.
 * A context loss restores that buffer, switches to the CPU copy, or opens a
 * safe mode with a rescue export when both retries fail. The document bytes
 * are never dropped.
 */

export type DeviceMode = "gpu" | "cpu" | "safe";

export interface DeviceSnapshot {
  revision: number;
  selection: readonly string[];
  /**
   * The document as bytes. A function is called only when the device is lost (K07), so a caller
   * does not have to serialize the document on every edit just to keep this snapshot current.
   */
  documentBytes: Uint8Array | (() => Uint8Array);
  buffer: Uint8Array;
}

export interface LossAttempt {
  restoreGpu: boolean;
  cpuAvailable: boolean;
}

export interface LossResult {
  mode: DeviceMode;
  revision: number;
  selection: string[];
  documentBytes: Uint8Array;
  buffer: Uint8Array;
  restored: boolean;
  rescueExport: Uint8Array | null;
  reason: "restored-gpu" | "cpu-fallback" | "safe-mode";
}

export class RenderDevice {
  mode: DeviceMode = "gpu";
  private snapshot: DeviceSnapshot;

  constructor(snapshot: DeviceSnapshot) {
    this.snapshot = snapshot;
  }

  note(snapshot: DeviceSnapshot): void {
    this.snapshot = snapshot;
  }

  /** The context came back (event or successful retry): leave CPU/safe mode. */
  restore(): DeviceMode {
    this.mode = "gpu";
    return this.mode;
  }

  lose(attempt: LossAttempt): LossResult {
    const held = this.snapshot.documentBytes;
    const documentBytes = (typeof held === "function" ? held() : held).slice();
    const selection = [...this.snapshot.selection];
    const buffer = this.snapshot.buffer.slice();
    const revision = this.snapshot.revision;
    if (attempt.restoreGpu) {
      this.mode = "gpu";
      return {
        mode: "gpu",
        revision,
        selection,
        documentBytes,
        buffer,
        restored: true,
        rescueExport: null,
        reason: "restored-gpu",
      };
    }
    if (attempt.cpuAvailable) {
      this.mode = "cpu";
      return {
        mode: "cpu",
        revision,
        selection,
        documentBytes,
        buffer,
        restored: true,
        rescueExport: null,
        reason: "cpu-fallback",
      };
    }
    this.mode = "safe";
    return {
      mode: "safe",
      revision,
      selection,
      documentBytes,
      buffer,
      restored: false,
      rescueExport: documentBytes.slice(),
      reason: "safe-mode",
    };
  }
}
