import { describe, expect, it, vi } from "vitest";
import {
  formatStorageBytes,
  readStorageEstimate,
  storageEstimateText,
  type StorageEstimateSource,
} from "./storageEstimate.ts";

describe("storage estimate (RS12)", () => {
  it("formats byte counts and handles invalid values", () => {
    expect(formatStorageBytes(512)).toBe("512 B");
    expect(formatStorageBytes(2 * 1024 * 1024)).toBe("2 MB");
    expect(formatStorageBytes(1.5 * 1024 * 1024 * 1024)).toBe("1,5 GB");
    expect(formatStorageBytes(Number.NaN)).toBe("nieznane");
    expect(formatStorageBytes(-1)).toBe("nieznane");
  });

  it("reports usage and quota when supported, including partial values", async () => {
    const both: StorageEstimateSource = {
      estimate: vi.fn().mockResolvedValue({ usage: 2 * 1024 * 1024, quota: 100 * 1024 * 1024 }),
    };
    const full = await readStorageEstimate(both);
    expect(full).toEqual({
      status: "available",
      usageBytes: 2 * 1024 * 1024,
      quotaBytes: 100 * 1024 * 1024,
    });
    expect(storageEstimateText(full)).toBe(
      "Szacowane użycie magazynu: 2 MB z 100 MB (2%).",
    );
    expect(
      storageEstimateText({ status: "available", usageBytes: 512, quotaBytes: 100 * 1024 * 1024 }),
    ).toBe("Szacowane użycie magazynu: 512 B z 100 MB (<1%).");

    const usageOnly = await readStorageEstimate({
      estimate: vi.fn().mockResolvedValue({ usage: 4096 }),
    });
    expect(usageOnly).toEqual({ status: "available", usageBytes: 4096, quotaBytes: null });
    expect(storageEstimateText(usageOnly)).toBe(
      "Szacowane użycie magazynu: 4 KB. Limit magazynu jest nieznany.",
    );

    const quotaOnly = await readStorageEstimate({
      estimate: vi.fn().mockResolvedValue({ quota: 1024 * 1024 }),
    });
    expect(quotaOnly).toEqual({ status: "available", usageBytes: null, quotaBytes: 1024 * 1024 });
    expect(storageEstimateText(quotaOnly)).toBe(
      "Szacowany limit magazynu: 1 MB. Użycie jest nieznane.",
    );
  });

  it("falls back cleanly when the API is missing, rejects, or returns invalid values", async () => {
    expect(await readStorageEstimate(null)).toEqual({ status: "unavailable" });
    expect(await readStorageEstimate({} as StorageEstimateSource)).toEqual({
      status: "unavailable",
    });
    expect(
      await readStorageEstimate({
        estimate: vi.fn().mockRejectedValue(new Error("denied")),
      }),
    ).toEqual({ status: "unavailable" });
    expect(
      await readStorageEstimate({
        estimate: vi.fn().mockResolvedValue({ usage: Number.NaN, quota: -1 }),
      }),
    ).toEqual({ status: "unavailable" });
    expect(
      await readStorageEstimate({
        estimate: vi.fn().mockResolvedValue({ usage: 10, quota: 0 }),
      }),
    ).toEqual({ status: "available", usageBytes: 10, quotaBytes: null });
    expect(storageEstimateText({ status: "loading" })).toBe(
      "Sprawdzam szacowane użycie magazynu…",
    );
    expect(storageEstimateText({ status: "unavailable" })).toBe(
      "Szacowane użycie magazynu jest niedostępne w tej przeglądarce.",
    );
  });
});
