// The document file of `mcp serve`. Other servers, the app and the person write the same file, so a save first
// proves that the file still holds what this server read or wrote last, and refuses when it does not.
import { createHash } from "node:crypto";
import { closeSync, linkSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { DocumentStore, createOwnerActor, packArchiveSync, withRequiredFeatures, type Document, type ImportArchive } from "@layouthero/core";
import { designPath, parseDesign } from "./designFile";

const sha256 = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");
const LOCK_WAIT_MS = 1_000;

const changed = (): Error =>
  new Error("DOCUMENT_CHANGED: the document file was changed by someone else since this server read it. Nothing was written. Call the reload tool (or restart the server), then propose the change again");

export class DocumentFile {
  /** Links resolved, so two servers that were given different names of one file see the same lock. */
  private readonly path: string;
  private digest = "";
  /** What a .lhproj holds beside the document: images, the brief, the manifest. Null for a JSON document. */
  private archive: ImportArchive | null = null;

  constructor(path: string) {
    this.path = designPath(path);
  }

  /** Reads the file again. When it cannot be used this throws, and the last known state still counts. */
  async load(): Promise<Document> {
    const bytes = readFileSync(this.path);
    const { document, archive } = await parseDesign(new Uint8Array(bytes), this.path);
    const valid = new DocumentStore({ document: document as Document, defaultActor: createOwnerActor("owner-1") }).getDocument();
    this.digest = sha256(bytes);
    this.archive = archive ?? null;
    return valid;
  }

  /** The files a .lhproj holds, by their SHA-256. */
  assets(): Record<string, Uint8Array> {
    return this.archive?.assets ?? {};
  }

  /** Throws when the file is not the one this server read or wrote last. */
  assertUnchanged(): void {
    if (!this.holds(this.path)) throw changed();
  }

  /**
   * Replaces the file in one step, or throws and leaves it as it is.
   *
   * Servers exclude each other with a lock file. A program that knows nothing of the lock can still write between
   * the check and the rename: the old file is therefore kept under a second name until after the rename, and put
   * back if it was written to. What remains is a program that itself replaces the file by a rename in the moment
   * between two adjacent system calls; Node has no call that closes that gap.
   */
  save(document: Document): void {
    const bytes = this.pack(document);
    const own = `${this.path}.${process.pid}.${Date.now()}`;
    const next = `${own}.tmp`;
    const previous = `${own}.old`;
    const unlock = this.lock();
    try {
      this.assertUnchanged();
      writeFileSync(next, bytes, { flag: "wx", flush: true, mode: statSync(this.path).mode & 0o777 });
      let kept = true;
      try {
        linkSync(this.path, previous);
      } catch {
        kept = false; // a disk without hard links
      }
      this.assertUnchanged();
      renameSync(next, this.path);
      if (kept && !this.holds(previous)) {
        renameSync(previous, this.path);
        throw changed();
      }
      this.digest = sha256(bytes);
    } finally {
      rmSync(next, { force: true });
      rmSync(previous, { force: true });
      unlock();
    }
  }

  /** The file in the form it was read: a .lhproj keeps its images and its brief. */
  private pack(document: Document): Uint8Array {
    if (!this.archive) return Buffer.from(JSON.stringify(withRequiredFeatures(document), null, 2) + "\n", "utf-8");
    const { assets, manifest, brief } = this.archive;
    const packed = packArchiveSync({ document, assets, manifest, brief }, sha256);
    if (!packed.ok || !packed.bytes) throw new Error(`the project could not be packed; nothing was written: ${packed.errors.join("; ")}`);
    const missing = packed.archive?.manifest.dependencies?.assets.filter((hash) => !(hash in assets)) ?? [];
    if (missing.length > 0) throw new Error(`ASSET_MISSING: the change uses an image that is not in the project file; nothing was written: ${missing.join(", ")}`);
    return packed.bytes;
  }

  private holds(path: string): boolean {
    try {
      return sha256(readFileSync(path)) === this.digest;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  /** A lock left by a killed program is never taken over: two servers could both do that and both save. */
  private lock(): () => void {
    const name = `${this.path}.lock`;
    const end = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        closeSync(openSync(name, "wx", 0o600));
        return () => rmSync(name, { force: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (Date.now() >= end) {
          throw new Error("DOCUMENT_BUSY: another server is saving this document. Nothing was written; try again. If no other server runs, a person can delete the .lock file next to the document");
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
  }
}
