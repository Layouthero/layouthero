import { describe, expect, it, vi } from "vitest";
import {
  diskFileUiState,
  openDiskFile,
  saveAsDiskFile,
  saveToDiskFile,
} from "./diskFileActions.ts";
import { MockIndexedDbEnvironment } from "../storage/__tests__/mockIndexedDb.ts";
import type { DiskFileConnection, DiskFileHandle } from "../storage/diskFile.ts";

const enc = (s: string) => new TextEncoder().encode(s);

class FakeHandle implements DiskFileHandle {
  bytes: Uint8Array | null = enc("old");
  permission: PermissionState = "granted";
  constructor(public readonly name = "a.lhproj") {}
  async getFile(): Promise<File> {
    return new File([this.bytes!], this.name);
  }
  async createWritable() {
    const self = this;
    return {
      async write(data: Uint8Array) { self.bytes = new Uint8Array(data); },
      async close() {},
      async abort() {},
    };
  }
  async queryPermission() { return this.permission; }
  async requestPermission() { this.permission = "granted"; return "granted" as const; }
  async isSameEntry(other: DiskFileHandle) { return other === this; }
}

function conn(handle: FakeHandle, lastHash: string | null = "h-old"): DiskFileConnection {
  return { projectId: "p1", fileName: handle.name, lastHash, lastSize: 3, documentRevision: null, stamp: null, handle };
}

describe("diskFileUiState", () => {
  it("shows no connected state where the interface is absent", () => {
    expect(diskFileUiState({ supported: false, connection: conn(new FakeHandle()), dirtySinceWrite: false })).toEqual({ kind: "unsupported" });
  });
  it("distinguishes saved, not written and not connected", () => {
    const handle = new FakeHandle();
    expect(diskFileUiState({ supported: true, connection: conn(handle), dirtySinceWrite: false })).toEqual({ kind: "saved", fileName: "a.lhproj" });
    expect(diskFileUiState({ supported: true, connection: conn(handle), dirtySinceWrite: true })).toEqual({ kind: "notWritten", fileName: "a.lhproj" });
    expect(diskFileUiState({ supported: true, connection: conn(handle), dirtySinceWrite: false, permission: "prompt" })).toEqual({ kind: "notConnected", fileName: "a.lhproj" });
    expect(diskFileUiState({ supported: true, connection: null, dirtySinceWrite: false })).toEqual({ kind: "unconnected" });
  });
});

describe("saveToDiskFile", () => {
  it("does nothing without a connection and never claims a file save", async () => {
    const notify = vi.fn();
    const res = await saveToDiskFile({ projectId: "p1", loadConnection: async () => null, buildBytes: async () => ({ bytes: enc("x"), fileName: "a.lhproj" }), notify });
    expect(res).toEqual({ kind: "unconnected" });
    expect(notify).not.toHaveBeenCalled();
  });

  it("writes a clean document that is not yet in the file", async () => {
    const handle = new FakeHandle();
    const res = await saveToDiskFile({
      projectId: "p1",
      loadConnection: async () => conn(handle, "h-old"),
      buildBytes: async () => ({ bytes: enc("new"), fileName: "a.lhproj" }),
      documentRevision: 3,
      notify: vi.fn(),
      write: async (connection, bytes) => {
        const file = await connection.handle.getFile();
        const current = new TextDecoder().decode(await file.arrayBuffer());
        if (current !== "old") return { ok: false, code: "changed_on_disk" as const };
        (connection.handle as FakeHandle).bytes = new Uint8Array(bytes);
        return { ok: true, connection };
      },
    });
    expect(res).toMatchObject({ kind: "written" });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("new");
  });

  it("without permission says saved in this browser, not written to the file", async () => {
    const handle = new FakeHandle();
    handle.permission = "prompt";
    const notify = vi.fn();
    const res = await saveToDiskFile({
      projectId: "p1",
      loadConnection: async () => conn(handle),
      buildBytes: async () => ({ bytes: enc("new"), fileName: "a.lhproj" }),
      notify,
    });
    expect(res).toMatchObject({ kind: "notConnected" });
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("a.lhproj"), "error");
  });
});

describe("saveAsDiskFile", () => {
  it("downloads instead of pretending to connect where the interface is absent", async () => {
    const download = vi.fn().mockResolvedValue(true);
    const res = await saveAsDiskFile({ projectId: "p1", supported: false, buildBytes: async () => ({ bytes: enc("x"), fileName: "a.lhproj" }), download, pickHandle: vi.fn() });
    expect(res).toEqual({ kind: "downloaded" });
    expect(download).toHaveBeenCalledOnce();
  });
});

describe("openDiskFile", () => {
  it("refuses bytes the import checks refuse, before importing", async () => {
    const handle = new FakeHandle("big.lhproj");
    handle.bytes = enc("x".repeat(10));
    const importArchive = vi.fn();
    const res = await openDiskFile({
      handle,
      importArchive,
      loadExisting: async () => null,
      maxBytes: 2,
      notify: vi.fn(),
    });
    expect(res).toMatchObject({ kind: "refused" });
    expect(importArchive).not.toHaveBeenCalled();
  });

  it("writes the sizes as the import window does", async () => {
    const handle = new FakeHandle("big.lhproj");
    handle.bytes = new Uint8Array(3 * 1024 * 1024);
    const notify = vi.fn();
    await openDiskFile({ handle, importArchive: vi.fn(), loadExisting: async () => null, maxBytes: 2 * 1024 * 1024, notify });
    // The number and its unit are held on one line.
    const said = (notify.mock.calls[0]![0] as string).replace(/[\u00a0\u202f\u2060]/g, " ");
    expect(said).toContain("3 MB");
    expect(said).toContain("2 MB");
    expect(said).not.toContain("3145728");
  });
});
