import { describe, expect, test } from "vitest";
import { RenderDevice } from "./deviceRecovery.ts";

const documentBytes = new TextEncoder().encode("revision-7-document");
const buffer = new Uint8Array([1, 2, 3, 4]);

describe("PF17 device loss", () => {
  test("context loss keeps the document revision and selection", () => {
    const device = new RenderDevice({
      revision: 7,
      selection: ["card-1"],
      documentBytes,
      buffer,
    });
    device.note({
      revision: 8,
      selection: ["card-1", "label"],
      documentBytes,
      buffer,
    });
    const restored = device.lose({ restoreGpu: false, cpuAvailable: true });
    expect(restored.mode).toBe("cpu");
    expect(restored.reason).toBe("cpu-fallback");
    expect(restored.revision).toBe(8);
    expect(restored.selection).toEqual(["card-1", "label"]);
    expect(Array.from(restored.documentBytes)).toEqual(Array.from(documentBytes));
    expect(Array.from(restored.buffer)).toEqual([1, 2, 3, 4]);
    expect(restored.rescueExport).toBeNull();
    expect(device.mode).toBe("cpu");
  });

  test("a failed retry opens safe mode and a rescue export without deleting the document", () => {
    const device = new RenderDevice({
      revision: 8,
      selection: ["label"],
      documentBytes,
      buffer,
    });
    const safe = device.lose({ restoreGpu: false, cpuAvailable: false });
    expect(safe.mode).toBe("safe");
    expect(safe.restored).toBe(false);
    expect(safe.reason).toBe("safe-mode");
    expect(safe.revision).toBe(8);
    expect(safe.selection).toEqual(["label"]);
    expect(safe.rescueExport).not.toBeNull();
    expect(Array.from(safe.rescueExport ?? [])).toEqual(Array.from(documentBytes));
    expect(Array.from(safe.documentBytes)).toEqual(Array.from(documentBytes));
    expect(device.mode).toBe("safe");
  });

  test("restore leaves safe mode and keeps the snapshot", () => {
    const device = new RenderDevice({ revision: 8, selection: ["label"], documentBytes, buffer });
    device.lose({ restoreGpu: false, cpuAvailable: false });
    expect(device.mode).toBe("safe");
    expect(device.restore()).toBe("gpu");
    expect(device.mode).toBe("gpu");
    const again = device.lose({ restoreGpu: false, cpuAvailable: true });
    expect(again.revision).toBe(8);
    expect(again.mode).toBe("cpu");
  });
});
