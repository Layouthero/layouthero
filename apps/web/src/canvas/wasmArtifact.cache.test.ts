import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadCanvasWasmBytes, resetCanvasWasmBytesForTests } from "./wasmArtifact.ts";

// PF16/D72: every editor open fetched the ~9.6 MB engine artifact again; the browser kept ~12 MB per
// open resident (renderer process +190 MB over ~20 opens). Opening N times must fetch once.
const WASM = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);

function okResponse(): Response {
  return new Response(WASM.slice(), { status: 200 });
}

describe("loadCanvasWasmBytes shares one fetch", () => {
  beforeEach(() => resetCanvasWasmBytesForTests());
  afterEach(() => {
    vi.unstubAllGlobals();
    resetCanvasWasmBytesForTests();
    document.head.querySelectorAll('meta[name="lh-app-version"]').forEach((m) => m.remove());
  });

  it("fetches once across 30 open/close cycles and across concurrent callers", async () => {
    const fetchMock = vi.fn(async () => okResponse());
    vi.stubGlobal("fetch", fetchMock);
    const concurrent = await Promise.all([loadCanvasWasmBytes(), loadCanvasWasmBytes(), loadCanvasWasmBytes()]);
    expect(concurrent[1]).toBe(concurrent[0]);
    for (let cycle = 0; cycle < 30; cycle += 1) {
      const controller = new AbortController();
      const bytes = await loadCanvasWasmBytes(controller.signal);
      expect(bytes).toBe(concurrent[0]);
      controller.abort(); // unmount after load must not disturb later opens
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("aborts only the caller that aborted; the shared fetch still resolves for others", async () => {
    let release!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (release = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    const first = new AbortController();
    const aborted = loadCanvasWasmBytes(first.signal);
    const other = loadCanvasWasmBytes(new AbortController().signal);
    first.abort();
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    release(okResponse());
    await expect(other).resolves.toBeInstanceOf(Uint8Array);
    await expect(loadCanvasWasmBytes(first.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never caches a failure: Retry reaches the network again", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("no", { status: 404 }))
      .mockResolvedValueOnce(okResponse());
    vi.stubGlobal("fetch", fetchMock);
    await expect(loadCanvasWasmBytes()).rejects.toThrow(/HTTP 404/);
    await Promise.resolve();
    await expect(loadCanvasWasmBytes()).resolves.toBeInstanceOf(Uint8Array);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refetches when the app version (and so the URL) changes", async () => {
    const fetchMock = vi.fn(async () => okResponse());
    vi.stubGlobal("fetch", fetchMock);
    await loadCanvasWasmBytes();
    const meta = document.createElement("meta");
    meta.name = "lh-app-version";
    meta.content = "v2";
    document.head.append(meta);
    await loadCanvasWasmBytes();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String((fetchMock.mock.calls as unknown[][])[1]![0])).toContain("v=v2");
  });
});
