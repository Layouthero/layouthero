import { describe, expect, it, vi } from "vitest";
import {
  connectDiskFile,
  deleteDiskConnection,
  diskFileMatches,
  diskFilesSupported,
  loadDiskConnection,
  overwriteDiskFile,
  requestDiskPermission,
  sha256Hex,
  writeDiskFile,
  type DiskFileHandle,
  type DiskFileWritable,
} from "./diskFile.ts";
import { HOST_OBJECT, MockIndexedDbEnvironment } from "./__tests__/mockIndexedDb.ts";

const enc = (s: string) => new TextEncoder().encode(s);

class FakeWritable implements DiskFileWritable {
  constructor(private readonly handle: FakeFileHandle, public readonly failOnWrite = false) {}
  async write(data: Uint8Array): Promise<void> {
    if (this.failOnWrite) throw new DOMException("disk full", "QuotaExceededError");
    this.handle.pending = new Uint8Array(data);
    this.handle.meanwhile?.();
  }
  async close(): Promise<void> {
    if (this.handle.pending) this.handle.bytes = this.handle.pending;
    this.handle.pending = null;
    this.handle.closeCount += 1;
  }
  async abort(): Promise<void> {
    this.handle.pending = null;
    this.handle.abortCount += 1;
  }
}

class FakeFileHandle implements DiskFileHandle {
  /** The database keeps a real handle with its methods; so does the stand-in database for this one. */
  readonly [HOST_OBJECT] = true;
  bytes: Uint8Array | null;
  pending: Uint8Array | null = null;
  permission: PermissionState = "granted";
  requestResult: PermissionState = "granted";
  failOnWrite = false;
  gone = false;
  closeCount = 0;
  abortCount = 0;
  /** What another program does while the bytes are being written. */
  meanwhile: (() => void) | null = null;
  constructor(public readonly name: string, initial: Uint8Array | null = enc("v1")) {
    this.bytes = initial ? new Uint8Array(initial) : null;
  }
  async getFile(): Promise<File> {
    if (this.gone || this.bytes === null) throw new DOMException("gone", "NotFoundError");
    return new File([this.bytes], this.name, { type: "application/octet-stream" });
  }
  async createWritable(): Promise<DiskFileWritable> {
    if (this.gone) throw new DOMException("gone", "NotFoundError");
    return new FakeWritable(this, this.failOnWrite);
  }
  async queryPermission(): Promise<PermissionState> {
    return this.permission;
  }
  async requestPermission(): Promise<PermissionState> {
    this.permission = this.requestResult;
    return this.permission;
  }
  async isSameEntry(other: DiskFileHandle): Promise<boolean> {
    return other === (this as unknown as DiskFileHandle);
  }
}

function opts() {
  const env = new MockIndexedDbEnvironment();
  return { indexedDB: env.factory as unknown as IDBFactory };
}

async function connected(projectId = "p1", handle = new FakeFileHandle("a.lhproj")) {
  const o = opts();
  const res = await connectDiskFile(projectId, handle, o);
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error("connect failed");
  return { ...o, handle, connection: res.value };
}

describe("diskFilesSupported", () => {
  it("is false on a phone and a tablet, also where their browser has the pickers", () => {
    const pickers = { showOpenFilePicker: () => {}, showSaveFilePicker: () => {} };
    const touch = () => ({ matches: true });
    const mouse = () => ({ matches: false });
    const on = (userAgent: string, matchMedia = mouse, mobile?: boolean) =>
      diskFilesSupported({ ...pickers, matchMedia, navigator: { userAgent, ...(mobile === undefined ? {} : { userAgentData: { mobile } }) } });
    expect(on("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/141.0 Safari/537.36")).toBe(true);
    expect(on("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/141.0 Edg/141.0")).toBe(true);
    expect(on("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/141.0 Safari/537.36")).toBe(true);
    expect(on("Mozilla/5.0 (Linux; Android 10; K) Chrome/141.0 Mobile Safari/537.36", touch, true)).toBe(false);
    expect(on("Mozilla/5.0 (Linux; Android 10; K) Chrome/141.0 Safari/537.36", touch, false)).toBe(false);
    // A tablet that asks for the desktop page names itself a computer; it has a finger and nothing that hovers.
    expect(on("Mozilla/5.0 (X11; Linux x86_64) Chrome/141.0 Safari/537.36", touch, false)).toBe(false);
  });

  it("is true only where both pickers exist", () => {
    expect(diskFilesSupported({} as never)).toBe(false);
    expect(diskFilesSupported({ showOpenFilePicker: () => {}, showSaveFilePicker: () => {} } as never)).toBe(true);
    expect(diskFilesSupported({ showOpenFilePicker: () => {} } as never)).toBe(false);
  });
});

describe("writeDiskFile", () => {
  it("writes when the disk bytes match the last known hash", async () => {
    const { handle, connection, ...o } = await connected();
    const res = await writeDiskFile(connection, enc("v2"), { ...o, documentRevision: 7 });
    expect(res).toMatchObject({ ok: true });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("v2");
    const stored = await loadDiskConnection("p1", o);
    expect(stored?.documentRevision).toBe(7);
    expect(stored?.fileName).toBe("a.lhproj");
  });

  it("refuses changed_on_disk and writes nothing", async () => {
    const { handle, connection, ...o } = await connected();
    handle.bytes = enc("edited-outside");
    const res = await writeDiskFile(connection, enc("v2"), o);
    expect(res).toMatchObject({ ok: false, code: "changed_on_disk" });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("edited-outside");
  });

  it("overwriteDiskFile writes after the person chose keep mine", async () => {
    const { handle, connection, ...o } = await connected();
    handle.bytes = enc("edited-outside");
    const res = await overwriteDiskFile(connection, enc("mine"), o);
    expect(res).toMatchObject({ ok: true });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("mine");
  });

  it("writes nothing over a change made while it was writing", async () => {
    const { handle, connection, ...o } = await connected();
    handle.meanwhile = () => void (handle.bytes = enc("synced-meanwhile"));
    const res = await writeDiskFile(connection, enc("v2"), o);
    expect(res).toMatchObject({ ok: false, code: "changed_on_disk" });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("synced-meanwhile");
    expect(handle.abortCount).toBe(1);
  });

  it("keep mine writes over the version the person was shown, and no other", async () => {
    const { handle, connection, ...o } = await connected();
    const seen = await sha256Hex(enc("shown-in-the-question"));
    handle.bytes = enc("changed-again-since");
    expect(await overwriteDiskFile(connection, enc("mine"), { ...o, seen })).toMatchObject({ ok: false, code: "changed_on_disk" });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("changed-again-since");
    handle.bytes = enc("shown-in-the-question");
    expect(await overwriteDiskFile(connection, enc("mine"), { ...o, seen })).toMatchObject({ ok: true });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("mine");
  });

  it("returns gone when the file was moved or deleted", async () => {
    const { handle, connection, ...o } = await connected();
    handle.gone = true;
    expect(await writeDiskFile(connection, enc("v2"), o)).toMatchObject({ ok: false, code: "gone" });
  });

  it("aborts a faulted write and leaves the old bytes", async () => {
    const { handle, connection, ...o } = await connected();
    handle.failOnWrite = true;
    const res = await writeDiskFile(connection, enc("v2"), o);
    expect(res).toMatchObject({ ok: false, code: "quota" });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("v1");
    expect(handle.abortCount).toBeGreaterThan(0);
  });

  it("returns not_connected when permission must be given again, denied when denied", async () => {
    const prompt = await connected("p-prompt");
    prompt.handle.permission = "prompt";
    expect(await writeDiskFile(prompt.connection, enc("v2"), prompt)).toMatchObject({ ok: false, code: "not_connected" });
    const denied = await connected("p-denied");
    denied.handle.permission = "denied";
    expect(await writeDiskFile(denied.connection, enc("v2"), denied)).toMatchObject({ ok: false, code: "denied" });
  });

  it("serializes two writes at once and lands the newest bytes", async () => {
    const { handle, connection, ...o } = await connected();
    const [first, second] = await Promise.all([
      writeDiskFile(connection, enc("first"), o),
      writeDiskFile(connection, enc("second"), o),
    ]);
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: true });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("second");
  });
});

describe("permissions and connections", () => {
  it("keeps the handle in the database itself, so a reloaded tab can use it", async () => {
    const { handle, connection, ...o } = await connected();
    void connection;
    const loaded = await loadDiskConnection("p1", o);
    expect(loaded?.handle).toBeDefined();
    expect(await loaded!.handle.isSameEntry(handle)).toBe(true);
    handle.bytes = enc("v1");
    expect(await writeDiskFile(loaded!, enc("after reload"), o)).toMatchObject({ ok: true });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("after reload");
  });

  it("requestDiskPermission requests only from a press and reports the outcome", async () => {
    const { handle, connection, ...o } = await connected();
    handle.permission = "prompt";
    handle.requestResult = "granted";
    expect(await requestDiskPermission(connection)).toMatchObject({ ok: true, code: "connected" });
    expect(handle.permission).toBe("granted");
  });

  it("gives the file to the project connected last, naming the one that had it", async () => {
    const o = opts();
    const handle = new FakeFileHandle("shared.lhproj");
    expect((await connectDiskFile("p1", handle, o)).ok).toBe(true);
    const second = await connectDiskFile("p2", handle, o);
    expect(second).toMatchObject({ ok: true, otherProjectId: "p1" });
    expect(await loadDiskConnection("p1", o)).toBeNull();
    expect((await loadDiskConnection("p2", o))?.fileName).toBe("shared.lhproj");
  });

  it("deleting a project for good removes its connection", async () => {
    const { ...o } = await connected();
    await deleteDiskConnection("p1", o);
    expect(await loadDiskConnection("p1", o)).toBeNull();
  });
});

// The browser writes into a file of its own beside the chosen one and puts it in its place only at `close()`
// (File System Standard, `createWritable`). A tab that ends before that leaves the chosen file as it was.
describe("a tab that ends in the middle of a write", () => {
  it("leaves the old file whole, and the record still speaks of the old file", async () => {
    const { handle, connection, ...o } = await connected("p-ends");
    const before = (await loadDiskConnection("p-ends", o))!.lastHash;
    let reached!: () => void;
    const writing = new Promise<void>((resolve) => (reached = resolve));
    handle.createWritable = async () => ({
      write: async () => {},
      // The tab is gone: `close()` never comes back.
      close: () => new Promise<void>(() => reached()),
      abort: async () => {},
    });
    void writeDiskFile(connection, enc("v2"), o);
    await writing;
    expect(new TextDecoder().decode(handle.bytes!)).toBe("v1");
    expect((await loadDiskConnection("p-ends", o))!.lastHash).toBe(before);
  });

  it("does not ask about its own bytes when the file was replaced and the record was not stored", async () => {
    const { handle, connection, ...o } = await connected("p-after");
    const whole = handle.createWritable.bind(handle);
    handle.createWritable = async () => {
      const writable = await whole();
      return {
        write: (data: Uint8Array) => writable.write(data),
        close: async () => {
          await writable.close();
          throw new DOMException("the tab ended here", "UnknownError");
        },
        abort: async () => {},
      };
    };
    await writeDiskFile(connection, enc("v2"), o);
    expect(new TextDecoder().decode(handle.bytes!)).toBe("v2");
    handle.createWritable = whole;

    // The next tab has what the database has.
    const reloaded = (await loadDiskConnection("p-after", o))!;
    expect(await diskFileMatches(reloaded)).toBe(true);
    expect(await writeDiskFile(reloaded, enc("v3"), { ...o, writerId: "the-next-tab" })).toMatchObject({ ok: true });
    expect(new TextDecoder().decode(handle.bytes!)).toBe("v3");
  });

  it("still asks when the bytes are neither the last known nor the ones being written", async () => {
    const { handle, connection, ...o } = await connected("p-else");
    handle.failOnWrite = true;
    await writeDiskFile(connection, enc("v2"), o);
    handle.failOnWrite = false;
    handle.bytes = enc("somebody else");
    const reloaded = (await loadDiskConnection("p-else", o))!;
    expect(await writeDiskFile(reloaded, enc("v3"), o)).toMatchObject({ ok: false, code: "changed_on_disk" });
  });
});

describe("a write always answers", () => {
  // A new file: nothing of it is read first, so the hash of the new bytes is the first thing to fail.
  it("says \"not written\" when the browser refuses to hash the bytes", async () => {
    const handle = new FakeFileHandle("new.lhproj", null);
    const options = opts();
    const res = await connectDiskFile("p1", handle, options);
    if (!res.ok) throw new Error(res.code);
    const digest = vi.spyOn(globalThis.crypto.subtle, "digest").mockRejectedValue(new DOMException("no", "OperationError"));
    try {
      await expect(writeDiskFile(res.value, enc("v2"), options)).resolves.toEqual({ ok: false, code: "failed" });
    } finally {
      digest.mockRestore();
    }
    expect(handle.bytes).toBeNull();
  });
});
