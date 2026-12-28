/**
 * @vitest-environment node
 *
 * V5-F14: the export worker keeps itself awake while it has a job. Firefox can leave a finished WebAssembly compile
 * waiting in a worker that has nothing else to do, so the engine never opened and no file came out (seen in about
 * one export of six in the built app).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const open = vi.hoisted(() => ({ settle: (_cause: Error) => {} }));
vi.mock("@layouthero/renderer", async (original) => ({
  ...(await original<object>()),
  openRustRenderer: () =>
    new Promise((_resolve, reject) => {
      open.settle = reject;
    }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("V5-F14 the export worker while the engine opens", () => {
  it("has a timer running from the start of a job to its end", async () => {
    const posted: { type: string }[] = [];
    const scope = { onmessage: null as ((event: { data: unknown }) => void) | null, postMessage: (message: { type: string }) => posted.push(message) };
    vi.stubGlobal("self", scope);
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(4)));
    await import("./exportAreas.worker.ts");
    vi.useFakeTimers();
    // An area export and a picture are jobs of the same worker.
    for (const [jobId, type] of [[1, "export"], [2, "picture"]] as const) {
      posted.length = 0;
      scope.onmessage!({ data: { type, jobId, wasmUrl: "/engine.wasm", locale: "en", layoutStress: false, input: {} } });
      expect(vi.getTimerCount()).toBe(0);
      scope.onmessage!({ data: { type: "go" } });
      await vi.advanceTimersByTimeAsync(1000);
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      open.settle(new Error("no engine"));
      await vi.advanceTimersByTimeAsync(1000);
      expect(posted.map((message) => message.type)).toEqual(["fatal"]);
      expect(vi.getTimerCount()).toBe(0);
    }
  });
});
