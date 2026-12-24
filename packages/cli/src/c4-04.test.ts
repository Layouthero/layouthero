import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assessFigmaImport, assessPenpotImport } from "./importers";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
// Committed C4-04 evidence is regenerated only on request (C4_04_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C4_04_WRITE === "1"
    ? path.join(repo, "docs/competitive/evidence/C4-04")
    : path.join(os.tmpdir(), "layouthero-c4-04");

const figmaFixture = {
  document: {
    children: [
      {
        type: "PAGE",
        id: "p1",
        children: [
          {
            type: "FRAME",
            id: "f1",
            children: [
              { type: "TEXT", id: "t1", characters: "Hello" },
              { type: "COMPONENT", id: "c1" },
              { type: "INSTANCE", id: "i1" },
              { type: "VECTOR", id: "v1" },
            ],
          },
        ],
      },
    ],
  },
};
const penpotFixture = {
  pages: [
    {
      id: "pg1",
      type: "page",
      shapes: [
        {
          id: "b1",
          type: "board",
          shapes: [
            { id: "pt1", type: "text", content: "Hello" },
            { id: "pc1", type: "component" },
            { id: "pi1", type: "instance" },
            { id: "pp1", type: "path" },
          ],
        },
      ],
    },
  ],
};

describe("C4-04 Figma and Penpot import assessments", () => {
  it("stops without permission and never calls fetch", async () => {
    let calls = 0;
    const deps = {
      fetchJson: async () => {
        calls += 1;
        return figmaFixture;
      },
    };
    const figmaNoToken = await assessFigmaImport({ fileKey: "abc", auth: {}, deps });
    const figmaWrongScope = await assessFigmaImport({
      fileKey: "abc",
      auth: { accessToken: "synthetic", scopes: ["comments:read"] },
      deps,
    });
    const penpotNoToken = await assessPenpotImport({ fileId: "abc", auth: {}, deps });
    const penpotWrongScope = await assessPenpotImport({
      fileId: "abc",
      auth: { accessToken: "synthetic", scopes: ["write:files"] },
      deps,
    });
    for (const result of [figmaNoToken, figmaWrongScope, penpotNoToken, penpotWrongScope]) {
      expect(result.ok).toBe(false);
      expect(result.error).toBe("PERMISSION_REQUIRED");
      expect(result.attempted).toBe(false);
      expect(result.networkCalls).toBe(0);
    }
    expect(calls).toBe(0);
  });

  it("maps frames/texts/components for both providers with separate rights, versions and losses", async () => {
    const figmaHeaders: Array<Record<string, string>> = [];
    const figma = await assessFigmaImport({
      fileKey: "file-1",
      auth: { accessToken: "synthetic-figma-token", scopes: ["file_read"] },
      deps: {
        fetchJson: async (url, init) => {
          expect(url).toBe("https://api.figma.com/v1/files/file-1");
          figmaHeaders.push(init.headers);
          return figmaFixture;
        },
      },
    });
    expect(figma.ok).toBe(true);
    expect(figma.provider).toBe("figma");
    expect(figma.apiVersion).toContain("REST API v1");
    expect(figma.mapping).toEqual({
      frames: ["f1"],
      texts: [{ id: "t1", text: "Hello" }],
      components: ["c1"],
      instances: ["i1"],
    });
    expect(figma.unmapped).toEqual(["v1"]);
    expect(figma.losses.length).toBeGreaterThan(2);
    expect(figma.rights.length).toBeGreaterThan(0);
    expect(figmaHeaders[0]!.Authorization).toBe("Bearer synthetic-figma-token");

    const penpotBodies: string[] = [];
    const penpot = await assessPenpotImport({
      fileId: "penpot-file-1",
      auth: { accessToken: "synthetic-penpot-token", scopes: ["read:files"] },
      deps: {
        fetchJson: async (_url, init) => {
          penpotBodies.push(init.body ?? "");
          return penpotFixture;
        },
      },
    });
    expect(penpot.ok).toBe(true);
    expect(penpot.provider).toBe("penpot");
    expect(penpot.apiVersion).toContain("get-file");
    expect(penpot.mapping).toEqual({
      frames: ["b1"],
      texts: [{ id: "pt1", text: "Hello" }],
      components: ["pc1"],
      instances: ["pi1"],
    });
    expect(penpot.unmapped).toEqual(["pp1"]);
    expect(penpot.losses.length).toBeGreaterThan(2);
    expect(penpotBodies[0]).toContain("penpot-file-1");

    fs.mkdirSync(evidenceDir, { recursive: true });
    fs.writeFileSync(
      path.join(evidenceDir, "assessment.json"),
      `${JSON.stringify(
        {
          schema: "layouthero-c4-04-import-assessment-v1",
          assessedAt: "2026-12-19",
          providers: {
            figma: {
              ...figma,
              sampleFixture: "figma document → page → frame/text/component/instance/vector",
            },
            penpot: {
              ...penpot,
              sampleFixture: "penpot page → board/text/component/instance/path",
            },
          },
          permissionGate: {
            figmaRequiredScope: "file_read",
            penpotRequiredScope: "read:files",
            withoutPermission: "PERMISSION_REQUIRED, attempted=false, networkCalls=0",
          },
        },
        null,
        2,
      )}\n`,
    );
  });
});
