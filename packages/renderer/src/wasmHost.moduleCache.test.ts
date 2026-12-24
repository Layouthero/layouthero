import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearCompiledWasmModulesForTests,
  compiledWasmModuleCountForTests,
  instantiateRustWasmHost,
} from "./wasmHost.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(here, "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const wasmReady = fs.existsSync(wasmPath);

// PF16/D72: opening and closing the editor 30 times compiled the engine 30 times and the browser kept the
// code of each compile (renderer process +190 MB until a plateau). One compile per artifact content must do.
describe.skipIf(!wasmReady)("instantiateRustWasmHost compiles each artifact once", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearCompiledWasmModulesForTests();
  });

  it("returns to one compiled module after N open/close cycles, also for separately fetched copies", async () => {
    clearCompiledWasmModulesForTests();
    const bytes = new Uint8Array(fs.readFileSync(wasmPath));
    const compile = vi.spyOn(WebAssembly, "compile");
    const instantiate = vi.spyOn(WebAssembly, "instantiate");

    for (let cycle = 0; cycle < 6; cycle += 1) {
      // The canvas, the font list and the bidi resolver each fetch their own copy of the bytes.
      const host = await instantiateRustWasmHost(cycle % 2 === 0 ? bytes : new Uint8Array(bytes));
      host.dispose();
    }

    expect(compile).toHaveBeenCalledTimes(1);
    expect(compiledWasmModuleCountForTests()).toBe(1);
    // Every instantiate after the first compile receives the module, never the raw bytes.
    for (const call of instantiate.mock.calls) {
      expect(call[0]).toBeInstanceOf(WebAssembly.Module);
    }
    expect(instantiate).toHaveBeenCalledTimes(6);
  });

  it("keeps instances independent: a disposed host does not break a live one", async () => {
    const bytes = new Uint8Array(fs.readFileSync(wasmPath));
    const first = await instantiateRustWasmHost(bytes);
    const second = await instantiateRustWasmHost(bytes);
    first.dispose();
    expect(() => first.fallbackFonts!()).toThrow(/disposed/);
    expect(second.fallbackFonts!().ok).toBe(true);
    second.dispose();
  });

  it("drops a failed compile so the next call can retry", async () => {
    clearCompiledWasmModulesForTests();
    const bogus = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0xff, 0xff]);
    await expect(instantiateRustWasmHost(bogus)).rejects.toThrow();
    await Promise.resolve();
    expect(compiledWasmModuleCountForTests()).toBe(0);
  });
});
