import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cmdBundle } from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const fixture = path.join(repo, "docs/acceptance/evidence/C3-05/fixture-document.json");
// Committed C4-03 evidence is regenerated only on request (C4_03_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C4_03_WRITE === "1"
    ? path.join(repo, "docs/acceptance/evidence/C4-03")
    : path.join(os.tmpdir(), "layouthero-c4-03");
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

describe("C4-03 CLI delivery bundle", () => {
  it("writes the collections of the tokens beside them, in their order", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-bundle-tokens-"));
    const document = JSON.parse(fs.readFileSync(fixture, "utf8"));
    const collections = [{ id: "brand", name: "Brand" }, { id: "empty", name: "Empty" }];
    document.token_collections = collections;
    const file = path.join(dir, "document.json");
    fs.writeFileSync(file, JSON.stringify(document));
    const outDir = path.join(dir, "bundle");
    await cmdBundle([file, "--out", outDir]);
    expect(JSON.parse(fs.readFileSync(path.join(outDir, "tokens.json"), "utf8")).token_collections).toEqual(collections);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("builds tokens/manifest/screenshots/issues/source archive with requirement→screen→source mapping", async () => {
    fs.mkdirSync(evidenceDir, { recursive: true });
    const requirementsPath = path.join(evidenceDir, "requirements.fixture.json");
    fs.writeFileSync(
      requirementsPath,
      `${JSON.stringify(
        [{ id: "REQ-1", requirement: "Render fixture frame in green", frameId: "n-1" }],
        null,
        2,
      )}\n`,
    );
    const pngPath = path.join(evidenceDir, "screen-n-1.fixture.png");
    fs.writeFileSync(pngPath, PNG_1X1);
    const outDir = path.join(evidenceDir, "bundle");
    fs.rmSync(outDir, { recursive: true, force: true });
    const code = await cmdBundle([
      fixture,
      "--out",
      outDir,
      "--requirements",
      requirementsPath,
      "--screenshot",
      `n-1=${pngPath}`,
    ]);
    expect(code).toBe(0);
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"));
    expect(manifest.status).toBe("complete");
    expect(manifest.requirementMapping).toEqual([
      expect.objectContaining({
        requirementId: "REQ-1",
        requirement: "Render fixture frame in green",
        pageId: "page-1",
        screenId: "page-1:n-1",
        frameId: "n-1",
        sourceNodeIds: ["n-1"],
        status: "mapped",
      }),
    ]);
    expect(fs.existsSync(path.join(outDir, "tokens.json"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "issues.json"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "archive.lhproj"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "screenshots/n-1.png"))).toBe(true);
    expect(fs.readdirSync(path.join(outDir, "source")).length).toBeGreaterThanOrEqual(3);
    for (const entry of manifest.files as Array<{ path: string; sha256: string; bytes: number }>) {
      const bytes = fs.readFileSync(path.join(outDir, entry.path));
      expect(bytes.byteLength).toBe(entry.bytes);
      expect(crypto.createHash("sha256").update(bytes).digest("hex")).toBe(entry.sha256);
    }
    expect(manifest.manualReview.keyboard.status).toBe("pending");
    const archiveBytes = fs.readFileSync(path.join(outDir, "archive.lhproj"));
    expect(archiveBytes.byteLength).toBe(manifest.sourceArchive.bytes);
    expect(crypto.createHash("sha256").update(archiveBytes).digest("hex")).toBe(manifest.sourceArchive.sha256);

    const shotBytes = fs.readFileSync(path.join(outDir, "screenshots/n-1.png"));
    expect(manifest.screenshots[0].sha256).toBe(
      crypto.createHash("sha256").update(shotBytes).digest("hex"),
    );

    fs.writeFileSync(
      path.join(evidenceDir, "report.json"),
      `${JSON.stringify(
        {
          schema: "layouthero-c4-03-bundle-v1",
          command: "layouthero bundle <fixture> --out <dir> --requirements <json> --screenshot n-1=<png>",
          fixture: path.relative(repo, fixture).split(path.sep).join("/"),
          status: manifest.status,
          files: manifest.files.map((f: { path: string; bytes: number }) => ({ path: f.path, bytes: f.bytes })),
          requirementMapping: manifest.requirementMapping,
          screenshots: manifest.screenshots,
          sourceArchive: manifest.sourceArchive,
          manualReview: manifest.manualReview,
          verifiedHashes: true,
        },
        null,
        2,
      )}\n`,
    );
  });

  it("does not degrade silently: missing screenshot is partial and unmapped requirement is blocked", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-c403-"));
    const reqPath = path.join(tmp, "req.json");
    fs.writeFileSync(reqPath, JSON.stringify([{ id: "REQ-1", frameId: "n-1" }]));
    const partialDir = path.join(tmp, "partial");
    const partialCode = await cmdBundle([fixture, "--out", partialDir, "--requirements", reqPath]);
    expect(partialCode).toBe(2);
    const partial = JSON.parse(fs.readFileSync(path.join(partialDir, "manifest.json"), "utf8"));
    expect(partial.status).toBe("partial");
    const partialIssues = JSON.parse(fs.readFileSync(path.join(partialDir, "issues.json"), "utf8"));
    expect(partialIssues.issues.some((i: any) => i.ruleId === "SCREENSHOT_MISSING")).toBe(true);

    fs.writeFileSync(reqPath, JSON.stringify([{ id: "REQ-404", frameId: "missing-frame" }]));
    const blockedDir = path.join(tmp, "blocked");
    const blockedCode = await cmdBundle([fixture, "--out", blockedDir, "--requirements", reqPath]);
    expect(blockedCode).toBe(2);
    const blocked = JSON.parse(fs.readFileSync(path.join(blockedDir, "manifest.json"), "utf8"));
    expect(blocked.status).toBe("blocked");
    expect(blocked.requirementMapping[0].status).toBe("unmapped");
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
