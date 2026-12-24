// C5-02 — proves the telemetry scan flags real tracking code and ignores
// declarations that state telemetry is absent / opt-in.
//
// Run: pnpm --filter @layouthero/core exec vitest run --root <repo> scripts/c5-02/telemetry-scan.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain .mjs module without types
import { scanText, TELEMETRY_PATTERNS, DECLARATION_EXCLUSIONS } from "./telemetry-scan.mjs";

const scan = (file: string, text: string): Array<{ line: number }> => scanText(file, text, TELEMETRY_PATTERNS);

describe("telemetry scan", () => {
  it("flags navigator.sendBeacon", () => {
    expect(scan("apps/web/src/x.ts", 'navigator.sendBeacon("/t", body);')).toHaveLength(1);
  });
  it("flags analytics SDK imports", () => {
    expect(scan("apps/web/src/x.ts", 'import posthog from "posthog-js";')).toHaveLength(1);
    expect(scan("apps/web/src/x.ts", 'import mixpanel from "mixpanel-browser";')).toHaveLength(1);
  });
  it("flags telemetry.send( and sendTelemetry(", () => {
    expect(scan("apps/web/src/x.ts", "telemetry.send(event);")).toHaveLength(1);
    expect(scan("packages/secrets/src/other.ts", "sendTelemetry(event);")).toHaveLength(1);
  });
  it("flags a telemetry call in an excluded file when the line is not an exact declaration", () => {
    expect(scan("packages/secrets/src/dataFlows.ts", "telemetry.send(event);")).toHaveLength(1);
    expect(scan("packages/provider/src/returnMeasurement.ts", 'category: "telemetry", fetch("https://t.example");')).toHaveLength(1);
  });
  it("ignores exact declaration lines in the scoped files", () => {
    expect(scan("packages/secrets/src/dataFlows.ts", 'id: "telemetry",')).toHaveLength(0);
    expect(scan("packages/secrets/src/dataFlows.ts", 'category: "telemetry",')).toHaveLength(0);
  });
  it("does not apply an exclusion in other files", () => {
    expect(scan("apps/web/src/x.ts", 'category: "telemetry",')).toHaveLength(1);
    expect(scan("packages/provider/src/other.ts", 'id: "telemetry",')).toHaveLength(1);
  });
  it("does not flag the real declaration lines, and every exclusion is used", () => {
    const root = new URL("../../", import.meta.url);
    for (const file of ["packages/provider/src/returnMeasurement.ts", "packages/secrets/src/dataFlows.ts"]) {
      expect(scan(file, readFileSync(fileURLToPath(new URL(file, root)), "utf8"))).toEqual([]);
    }
    const sources = new Map<string, string[]>();
    for (const e of DECLARATION_EXCLUSIONS as Array<{ file: string; line: RegExp; reason: string }>) {
      if (!sources.has(e.file)) sources.set(e.file, readFileSync(fileURLToPath(new URL(e.file, root)), "utf8").split("\n").map((l) => l.trim()));
      expect(e.reason.length).toBeGreaterThan(10);
      expect(sources.get(e.file)!.some((l) => e.line.test(l))).toBe(true);
    }
  });
});
