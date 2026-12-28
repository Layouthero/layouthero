// SE01: the third-party notices shipped in the web build list every production dependency
// (JS bundled into apps/web + Rust crates compiled into lh_adapter.wasm) with its licence text.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ROOT,
  collectComponents,
  componentId,
  missingNotices,
  parseNoticeIds,
  readCommittedNotices,
  renderNotices,
} from "./notices.mts";

const components = collectComponents();
const committed = readCommittedNotices();

describe("SE01 third-party notices", () => {
  it("covers the real production trees: npm and cargo, no workspace packages, no type-only packages", () => {
    const ids = components.map(componentId);
    expect(ids.some((id) => id.startsWith("npm:react@"))).toBe(true);
    expect(ids.some((id) => id.startsWith("npm:lucide-react@"))).toBe(true);
    expect(ids.filter((id) => id.startsWith("cargo:")).length).toBeGreaterThan(50);
    expect(ids.some((id) => id.includes("@layouthero/") || id.startsWith("cargo:lh-"))).toBe(false);
    expect(ids.some((id) => id.startsWith("npm:@types/"))).toBe(false);
  });

  it("the committed apps/web/public file has an entry for every bundled dependency", () => {
    expect(committed, "run `pnpm run notices`").not.toBeNull();
    expect(missingNotices(components, committed!)).toEqual([]);
  });

  it("the committed file is exactly what the lockfiles produce (no stale notices)", () => {
    expect(committed).toBe(renderNotices(components));
  });

  it("negative: a bundled dependency without an entry is detected", () => {
    const extra = { ecosystem: "npm" as const, name: "left-pad-not-listed", version: "1.0.0" };
    expect(missingNotices([...components, extra], committed!)).toEqual(["npm:left-pad-not-listed@1.0.0"]);
    const withoutReact = committed!.split("\n").filter((line) => !line.startsWith("- npm:react@")).join("\n");
    expect(missingNotices(components, withoutReact).some((id) => id.startsWith("npm:react@"))).toBe(true);
  });

  it("every component has a licence text or declares a real licence; nothing is UNKNOWN", () => {
    for (const c of components) {
      expect(c.license, componentId(c)).not.toBe("UNKNOWN");
      if (c.files.length === 0) expect(c.license.length, componentId(c)).toBeGreaterThan(0);
    }
    expect(components.filter((c) => c.files.length > 0).length).toBeGreaterThan(components.length * 0.9);
    // Every referenced text id is present in the licence-text section.
    for (const [, ref] of committed!.matchAll(/\b(T-[0-9a-f]{12})\(/g)) {
      expect(committed!.includes(`----- ${ref} -----`), ref).toBe(true);
    }
  });

  it("names both icon sets with their license texts, the Feather part included", () => {
    expect(committed).toMatch(/^- icons:lucide-static@1\.96\.0 \| ISC \| T-[0-9a-f]{12}\(LICENSE\) /m);
    expect(committed).toMatch(/^- icons:@phosphor-icons\/core@2\.1\.1 \| MIT \| T-[0-9a-f]{12}\(LICENSE\) /m);
    expect(committed).toContain("Copyright (c) 2013-present Cole Bemis");
    expect(committed).toContain("Copyright (c) 2023 Phosphor Icons");
  });

  it("covers the picture encoders, with the license of the library inside the WebP module", () => {
    const ids = components.map(componentId);
    for (const id of ["npm:@jsquash/webp@1.5.0", "cargo:ravif@0.13.0", "cargo:rav1e@0.8.1", "cargo:image@0.25.10"]) expect(ids).toContain(id);
    // libwebp is compiled into the module of @jsquash/webp: its license and its version stand in the file.
    expect(committed).toContain("Copyright (c) 2010, Google Inc.");
    expect(committed).toContain("libwebp 1.1.0");
    const rav1e = components.find((c) => c.name === "rav1e")!;
    expect(rav1e.files.map((file) => file.name)).toEqual(expect.arrayContaining(["LICENSE", "PATENTS"]));
  });

  it("states the project licence and does not change it", () => {
    expect(committed).toContain("AGPL-3.0-only");
    expect(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).license).toBe("AGPL-3.0-only");
    expect(parseNoticeIds(committed!).length).toBe(components.length);
  });
});
