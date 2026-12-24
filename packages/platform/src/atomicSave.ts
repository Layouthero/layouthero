// RS18 — safe desktop save: temp file next to the target, integrity check, atomic replace,
// external-change detection and recovery. Platform-independent logic over a small file port.
// The in-memory port injects faults (disconnect, torn write); the node port uses real fs calls
// on the host running the tests. Real removable-media, network and per-OS filesystem behaviour
// is not exercised here (see docs/production-plan/evidence/RS18/README.md).
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fromJson } from "@layouthero/core";
import type { LocalFilePort } from "./nativeHost";

export interface AtomicFsPort {
  /** Bytes of the file, or null when it does not exist. */
  readFile(filePath: string): Uint8Array | null;
  /** Create or truncate and write. May throw part-way (torn write). */
  writeFile(filePath: string, bytes: Uint8Array): void;
  /** Flush file content to stable storage. */
  fsync(filePath: string): void;
  /** Atomic replace of `to` by `from` on one filesystem. */
  rename(from: string, to: string): void;
  remove(filePath: string): void;
  /** File names (not paths) directly inside the directory. */
  list(dir: string): string[];
  /** Best-effort flush of the directory entry after rename. */
  syncDir(dir: string): void;
}

export function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const TEMP_SUFFIX = ".lhsave";

function splitPath(target: string): { dir: string; base: string } {
  const normalized = target.replace(/\\/g, "/");
  const index = normalized.lastIndexOf("/");
  return index < 0
    ? { dir: ".", base: normalized }
    : { dir: normalized.slice(0, index) || "/", base: normalized.slice(index + 1) };
}

function join(dir: string, name: string): string {
  return dir === "/" ? `/${name}` : `${dir}/${name}`;
}

/** Temp file name is bound to target and content digest so recovery can tell complete from partial. */
export function tempPathFor(target: string, sha256: string): string {
  const { dir, base } = splitPath(target);
  return join(dir, `.${base}.${sha256}${TEMP_SUFFIX}`);
}

function tempPattern(base: string): RegExp {
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\.${escaped}\\.([0-9a-f]{64})${TEMP_SUFFIX}$`);
}

export type ExternalChoice = "keep-mine" | "keep-theirs" | "save-copy";
export const EXTERNAL_CHOICES: readonly ExternalChoice[] = ["keep-mine", "keep-theirs", "save-copy"];

export type AtomicSaveResult =
  | { ok: true; sha256: string; bytes: number; dirSynced: boolean; alreadyApplied?: true }
  | {
      ok: false;
      code: "EXTERNAL_CHANGE" | "INTEGRITY_FAILED" | "VERIFY_FAILED" | "IO_FAILED";
      reason: string;
      /** Digest of the file currently on disk (EXTERNAL_CHANGE only; null when it vanished). */
      currentSha256?: string | null;
      choices?: readonly ExternalChoice[];
    };

export interface AtomicSaveOptions {
  /**
   * Digest of the file as last read or written by this editor; null means the file must not exist.
   * Undefined skips the external-change check (explicit overwrite).
   */
  baseSha256?: string | null;
  /** Returns an error message when the bytes are not a valid document, else null. */
  verify?: (bytes: Uint8Array) => string | null;
}

/** Verifier for plain document JSON files. */
export function documentJsonVerifier(bytes: Uint8Array): string | null {
  try {
    fromJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function digestOrNull(port: AtomicFsPort, target: string): string | null {
  const existing = port.readFile(target);
  return existing === null ? null : sha256Bytes(existing);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && sha256Bytes(a) === sha256Bytes(b);
}

/**
 * Save `bytes` over `target`: validate, write a temp file beside the target, fsync, read it back,
 * re-check that nobody else changed the target, atomically rename, verify the result.
 * On any failure the target keeps its previous complete content.
 */
export function atomicSave(
  port: AtomicFsPort,
  target: string,
  bytes: Uint8Array,
  options: AtomicSaveOptions = {},
): AtomicSaveResult {
  const expected = sha256Bytes(bytes);
  const temp = tempPathFor(target, expected);
  const { dir } = splitPath(target);
  const verifyError = options.verify?.(bytes) ?? null;
  if (verifyError !== null) {
    return { ok: false, code: "VERIFY_FAILED", reason: `content failed validation: ${verifyError}` };
  }

  const conflict = (current: string | null): AtomicSaveResult => ({
    ok: false,
    code: "EXTERNAL_CHANGE",
    reason: "target file was changed outside the editor since it was opened",
    currentSha256: current,
    choices: EXTERNAL_CHOICES,
  });

  try {
    if (options.baseSha256 !== undefined) {
      const current = digestOrNull(port, target);
      // Target already holds exactly these bytes (an earlier attempt committed): idempotent success.
      if (current === expected) {
        return { ok: true, sha256: expected, bytes: bytes.length, dirSynced: false, alreadyApplied: true };
      }
      if (current !== options.baseSha256) return conflict(current);
    }
    port.writeFile(temp, bytes);
    port.fsync(temp);
    const readBack = port.readFile(temp);
    if (readBack === null || !sameBytes(readBack, bytes)) {
      port.remove(temp);
      return { ok: false, code: "INTEGRITY_FAILED", reason: "temp file does not match the bytes written" };
    }
    if (options.baseSha256 !== undefined) {
      const current = digestOrNull(port, target);
      if (current !== options.baseSha256) {
        port.remove(temp);
        return conflict(current);
      }
    }
    port.rename(temp, target);
    let dirSynced = true;
    try {
      port.syncDir(dir);
    } catch {
      // The rename already replaced the target; a failed directory flush only weakens durability.
      dirSynced = false;
    }
    const finalBytes = port.readFile(target);
    if (finalBytes === null || !sameBytes(finalBytes, bytes)) {
      return { ok: false, code: "INTEGRITY_FAILED", reason: "target does not match the saved bytes after rename" };
    }
    return { ok: true, sha256: expected, bytes: bytes.length, dirSynced };
  } catch (error) {
    try {
      port.remove(temp);
    } catch {
      // The medium may be gone; recovery removes the temp file on next start.
    }
    return { ok: false, code: "IO_FAILED", reason: error instanceof Error ? error.message : String(error) };
  }
}

export interface RecoveryReport {
  target: { present: boolean; sha256: string | null; valid: boolean; reason: string | null };
  /** Temp files whose content matches their digest (write finished before the interruption). */
  completeTemps: Array<{ path: string; sha256: string }>;
  /** Temp files that were incomplete or corrupt and have been removed. */
  removedTemps: string[];
}

/**
 * Inspect the directory after an interrupted save. The target is always a complete earlier or
 * new version because replacement is a single rename; partial temp files are removed and complete
 * ones are reported so the caller can promote or discard them. Nothing is promoted automatically.
 */
export function recoverAfterInterruption(
  port: AtomicFsPort,
  target: string,
  options: Pick<AtomicSaveOptions, "verify"> = {},
): RecoveryReport {
  const { dir, base } = splitPath(target);
  const bytes = port.readFile(target);
  const verifyError = bytes === null ? null : (options.verify?.(bytes) ?? null);
  const report: RecoveryReport = {
    target: {
      present: bytes !== null,
      sha256: bytes === null ? null : sha256Bytes(bytes),
      valid: bytes !== null && verifyError === null,
      reason: verifyError,
    },
    completeTemps: [],
    removedTemps: [],
  };
  const pattern = tempPattern(base);
  for (const name of port.list(dir).sort()) {
    const match = pattern.exec(name);
    if (!match) continue;
    const tempPath = join(dir, name);
    const content = port.readFile(tempPath);
    const complete =
      content !== null && sha256Bytes(content) === match[1] && (options.verify?.(content) ?? null) === null;
    if (complete) {
      report.completeTemps.push({ path: tempPath, sha256: match[1]! });
    } else {
      port.remove(tempPath);
      report.removedTemps.push(tempPath);
    }
  }
  return report;
}

/** Promote a complete temp file reported by recovery. Refuses when it no longer matches its digest. */
export function promoteRecoveredTemp(
  port: AtomicFsPort,
  target: string,
  tempPath: string,
  options: Pick<AtomicSaveOptions, "verify"> = {},
): AtomicSaveResult {
  const content = port.readFile(tempPath);
  if (content === null) return { ok: false, code: "INTEGRITY_FAILED", reason: "temp file is gone" };
  port.remove(tempPath);
  return atomicSave(port, target, content, { verify: options.verify });
}

export function discardRecoveredTemp(port: AtomicFsPort, tempPath: string): void {
  port.remove(tempPath);
}

export function conflictCopyPath(port: AtomicFsPort, target: string): string {
  const { dir, base } = splitPath(target);
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  for (let n = 1; ; n += 1) {
    const candidate = join(dir, `${stem} (copy ${n})${ext}`);
    if (port.readFile(candidate) === null) return candidate;
  }
}

export type ConflictResolution =
  | { ok: true; action: "overwrote-external"; sha256: string }
  | { ok: true; action: "adopted-external"; sha256: string; bytes: Uint8Array }
  | { ok: true; action: "saved-copy"; copyPath: string; sha256: string }
  | Extract<AtomicSaveResult, { ok: false }>;

/**
 * Resolve an EXTERNAL_CHANGE conflict with the user's explicit choice.
 * keep-mine overwrites the external version, keep-theirs adopts it and writes nothing,
 * save-copy writes our bytes beside the target and leaves the external version untouched.
 */
export function resolveExternalChange(
  port: AtomicFsPort,
  target: string,
  bytes: Uint8Array,
  choice: ExternalChoice,
  options: Pick<AtomicSaveOptions, "verify"> = {},
): ConflictResolution {
  switch (choice) {
    case "keep-mine": {
      const result = atomicSave(port, target, bytes, { verify: options.verify });
      return result.ok ? { ok: true, action: "overwrote-external", sha256: result.sha256 } : result;
    }
    case "keep-theirs": {
      const theirs = port.readFile(target);
      if (theirs === null) {
        return { ok: false, code: "IO_FAILED", reason: "external version is no longer present" };
      }
      return { ok: true, action: "adopted-external", sha256: sha256Bytes(theirs), bytes: theirs };
    }
    case "save-copy": {
      const copyPath = conflictCopyPath(port, target);
      const result = atomicSave(port, copyPath, bytes, { baseSha256: null, verify: options.verify });
      return result.ok ? { ok: true, action: "saved-copy", copyPath, sha256: result.sha256 } : result;
    }
  }
}

// --- ports ---------------------------------------------------------------

export type FaultMode = "throw" | "torn-write";
export type FsOperation = "writeFile" | "fsync" | "rename" | "remove" | "syncDir" | "readFile";

/** In-memory filesystem with deterministic fault injection. rename is all-or-nothing. */
export class FaultInjectingMemoryFs implements AtomicFsPort {
  private readonly files = new Map<string, Uint8Array>();
  private opCount = 0;
  private failAtOp: number | null = null;
  private mode: FaultMode = "throw";
  private disconnected = false;
  readonly trace: string[] = [];

  seed(filePath: string, bytes: Uint8Array): void {
    this.files.set(filePath, bytes.slice());
  }

  /** Disconnect the "disk" at the nth mutating operation (1-based); every later call also fails. */
  failAt(operation: number | null, mode: FaultMode = "throw"): void {
    this.failAtOp = operation;
    this.mode = mode;
    this.opCount = 0;
    this.disconnected = false;
    this.trace.length = 0;
  }

  /** Reattach the disk: later calls work again, content stays as the interruption left it. */
  reconnect(): void {
    this.failAtOp = null;
    this.disconnected = false;
    this.opCount = 0;
  }

  mutatingOperations(): number {
    return this.opCount;
  }

  private tick(operation: FsOperation, filePath: string): boolean {
    if (this.disconnected) throw new Error(`device disconnected (${operation} ${filePath})`);
    this.opCount += 1;
    this.trace.push(`${operation}:${filePath}`);
    if (this.failAtOp !== null && this.opCount === this.failAtOp) {
      this.disconnected = true;
      return true;
    }
    return false;
  }

  readFile(filePath: string): Uint8Array | null {
    if (this.disconnected) throw new Error(`device disconnected (readFile ${filePath})`);
    return this.files.get(filePath)?.slice() ?? null;
  }

  writeFile(filePath: string, bytes: Uint8Array): void {
    if (this.tick("writeFile", filePath)) {
      if (this.mode === "torn-write") this.files.set(filePath, bytes.slice(0, Math.floor(bytes.length / 2)));
      throw new Error(`device disconnected (writeFile ${filePath})`);
    }
    this.files.set(filePath, bytes.slice());
  }

  fsync(filePath: string): void {
    if (this.tick("fsync", filePath)) throw new Error(`device disconnected (fsync ${filePath})`);
  }

  rename(from: string, to: string): void {
    if (this.tick("rename", from)) throw new Error(`device disconnected (rename ${from})`);
    const content = this.files.get(from);
    if (!content) throw new Error(`ENOENT: ${from}`);
    this.files.set(to, content);
    this.files.delete(from);
  }

  remove(filePath: string): void {
    if (this.tick("remove", filePath)) throw new Error(`device disconnected (remove ${filePath})`);
    this.files.delete(filePath);
  }

  syncDir(dir: string): void {
    if (this.tick("syncDir", dir)) throw new Error(`device disconnected (syncDir ${dir})`);
  }

  list(dir: string): string[] {
    const prefix = dir === "/" ? "/" : `${dir}/`;
    return [...this.files.keys()]
      .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes("/"))
      .map((key) => key.slice(prefix.length));
  }
}

/** Real filesystem port (synchronous node:fs). */
export const nodeAtomicFs: AtomicFsPort = {
  readFile(filePath) {
    try {
      return new Uint8Array(fs.readFileSync(filePath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  },
  writeFile(filePath, bytes) {
    fs.writeFileSync(filePath, bytes);
  },
  fsync(filePath) {
    const fd = fs.openSync(filePath, "r+");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  },
  rename(from, to) {
    fs.renameSync(from, to);
  },
  remove(filePath) {
    fs.rmSync(filePath, { force: true });
  },
  list(dir) {
    return fs.readdirSync(dir);
  },
  syncDir(dir) {
    // Directory fsync is not supported on every platform; failure here is not a save failure.
    try {
      const fd = fs.openSync(path.resolve(dir), "r");
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      // ignore
    }
  },
};

/**
 * LocalFilePort whose writes are atomic and detect external changes. Plugs into
 * createLocalFileAccess/createFileBackedHostSession so draft saves use this path.
 * A failed write throws, which the host session reports and retries as a draft.
 */
export function createAtomicLocalFilePort(
  port: AtomicFsPort,
  options: Pick<AtomicSaveOptions, "verify"> = { verify: documentJsonVerifier },
): LocalFilePort & { baseSha256(filePath: string): string | null | undefined } {
  const known = new Map<string, string | null>();
  return {
    read(filePath) {
      const bytes = port.readFile(filePath);
      if (bytes === null) throw new Error(`file not found: ${filePath}`);
      known.set(filePath, sha256Bytes(bytes));
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    },
    write(filePath, content) {
      const result = atomicSave(port, filePath, new TextEncoder().encode(content), {
        baseSha256: known.has(filePath) ? known.get(filePath)! : null,
        verify: options.verify,
      });
      if (!result.ok) throw new Error(`${result.code}: ${result.reason}`);
      known.set(filePath, result.sha256);
    },
    baseSha256: (filePath) => known.get(filePath),
  };
}
