import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  parseId,
  sha256Hex,
  toJson,
  type Document,
  type Node,
} from "@layouthero/core";
import {
  createCheckpointRepository,
  type IndexedDbCheckpointRepository,
} from "./index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
  type MockFaultInjector,
} from "./__tests__/mockIndexedDb.ts";

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/core/src/__fixtures__",
);

const PNG_1X1_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PNG_BYTES = new Uint8Array(Buffer.from(PNG_1X1_BASE64, "base64"));
const SVG_BYTES = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>',
);

function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createRepo(env: MockIndexedDbEnvironment): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-rs13-failure-injection",
    tabId: "tab-rs13",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 19, 12, 0, tick++)),
  });
}

function makeRectNode(id: string): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: `Rect ${id}`,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 10, y: 20, width: 120, height: 80, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "solid", r: 45, g: 120, b: 240, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

type FailureKind = "journal" | "checkpoint-index" | "asset" | "migration";

interface RoundResult {
  round: number;
  seed: number;
  kind: FailureKind;
  parameters: Record<string, string | number>;
  operation: string;
  lastConfirmedRevision: number | null;
  failureReturned: boolean;
  errorCode: string | null;
  expectedBefore: string;
  actualAfter: string;
  zeroLossWithinBoundary: boolean;
  reproduction: string;
}

function addRect(document: Document, nodeId: string): Document {
  const store = new DocumentStore({ document });
  const result = store.applyBatch({
    expected_revision: document.manifest.revision,
    operations: [{ kind: "CreateNode", node: makeRectNode(nodeId) }],
  });
  if (!result.ok) {
    throw new Error(`Failed to apply test edit: ${JSON.stringify(result.error)}`);
  }
  return store.getDocument();
}

async function baselineProject(
  repo: IndexedDbCheckpointRepository,
  env: MockIndexedDbEnvironment,
): Promise<{
  projectId: string;
  revision: number;
  document: Document;
  assetSha: string;
}> {
  void env;
  const projectId = "proj-rs13-baseline";
  const created = await repo.createProject({
    projectId,
    documentId: "doc-rs13-baseline",
    title: "RS13 Baseline",
    initialAssets: [{ bytes: PNG_BYTES, mimeType: "image/png", width: 1, height: 1 }],
  });
  if (!created.ok) throw new Error(created.error.message);
  const edited = addRect(created.value.document, "node-rs13-baseline");
  const committed = await repo.commit({
    projectId,
    expectedRevision: created.value.revision,
    document: edited,
  });
  if (!committed.ok) throw new Error(committed.error.message);
  const assetSha = await sha256Hex(PNG_BYTES);
  return {
    projectId,
    revision: committed.value.revision,
    document: edited,
    assetSha,
  };
}

async function runRound(round: number): Promise<RoundResult> {
  const seed = (0x5eed0000 + round) >>> 0;
  const rng = mulberry32(seed);
  const kindRoll = rng();
  const kinds: FailureKind[] = ["journal", "checkpoint-index", "asset", "migration"];
  const kind = kinds[Math.floor(kindRoll * kinds.length)]!;
  const env = new MockIndexedDbEnvironment();
  const repo = createRepo(env);
  const baseline = await baselineProject(repo, env);
  const expectedBefore = toJson(baseline.document);
  const beforeOpen = await repo.open(baseline.projectId);
  if (!beforeOpen.ok) throw new Error(beforeOpen.error.message);

  let parameters: Record<string, string | number> = {};
  let operation = "";
  let resultOk = true;
  let errorCode: string | null = null;

  if (kind === "journal" || kind === "checkpoint-index") {
    const targetStore = kind === "journal" ? "journal" : "checkpoints";
    parameters = { targetStore, failAt: "put" };
    operation = `commit edit rev ${baseline.revision + 1} with put fault on "${targetStore}"`;
    const nextDoc = addRect(baseline.document, "node-rs13-failed-edit");
    let injectorHits = 0;
    const injector: MockFaultInjector = (ctx) => {
      if (ctx.storeName === targetStore && ctx.operation === "put") {
        injectorHits += 1;
        return new DOMException(`Simulated ${targetStore} write failure (seed ${seed})`, "QuotaExceededError");
      }
      return null;
    };
    env.faultInjector = injector;
    const result = await repo.commit({
      projectId: baseline.projectId,
      expectedRevision: baseline.revision,
      document: nextDoc,
      journal: [],
    });
    env.faultInjector = null;
    resultOk = result.ok;
    parameters.injectorHits = injectorHits;
    if (!result.ok) errorCode = result.error.code;
  } else if (kind === "asset") {
    const targetStore = rng() < 0.5 ? "assets" : "assetBlobs";
    parameters = { targetStore };
    operation = `putProjectAsset new SVG with put fault on "${targetStore}"`;
    env.faultInjector = (ctx) => {
      if (ctx.storeName === targetStore && ctx.operation === "put") {
        return new DOMException(`Simulated ${targetStore} write failure (seed ${seed})`, "UnknownError");
      }
      return null;
    };
    const result = await repo.putProjectAsset({
      projectId: baseline.projectId,
      expectedRevision: baseline.revision,
      draft: { bytes: SVG_BYTES, mimeType: "image/svg+xml", width: 8, height: 8 },
    });
    env.faultInjector = null;
    resultOk = result.ok;
    if (!result.ok) errorCode = result.error.code;
  } else {
    const fixture = "archive-v0-doc-v0.lhproj";
    const originalBytes = new Uint8Array(fs.readFileSync(path.join(fixturesDir, fixture)));
    const originalDigest = await sha256Hex(originalBytes);
    const hook: "before" | "after" = rng() < 0.5 ? "before" : "after";
    const stepIndex = Math.floor(rng() * 3);
    parameters = { fixture, hook, stepIndex };
    operation = `import ${fixture} with migration failure ${hook} step #${stepIndex}`;
    const bytes = originalBytes.slice();
    env.faultInjector = (ctx) => {
      // Fail any write after the failed migration hook, so an accidentally started
      // import cannot commit silently during the negative test.
      return new DOMException(`Unexpected write ${ctx.storeName}.${ctx.operation} after migration failure`, "UnknownError");
    };
    const result = await repo.importProjectArchive({
      bytes,
      newProjectId: `proj-rs13-migration-${round}`,
      newDocumentId: `doc-rs13-migration-${round}`,
      migrationOptions: {
        onBeforeStep: (_step, index) => {
          if (hook === "before" && index === stepIndex) {
            throw new Error(`Simulated migration failure before step ${index} (seed ${seed})`);
          }
        },
        onAfterStep: (_step, index) => {
          if (hook === "after" && index === stepIndex) {
            throw new Error(`Simulated migration failure after step ${index} (seed ${seed})`);
          }
        },
      },
    });
    env.faultInjector = null;
    resultOk = result.ok;
    if (!result.ok) errorCode = result.error.code;
    parameters.originalDigest = originalDigest;
    parameters.bytesUnchanged = (await sha256Hex(bytes)) === originalDigest ? "yes" : "no";
  }

  // Verify the last confirmed state is intact after the failed write.
  const afterOpen = await repo.open(baseline.projectId);
  let actualAfter = "open-failed";
  let zeroLoss = false;
  if (afterOpen.ok) {
    actualAfter = toJson(afterOpen.value.document);
    const projects = await repo.listProjects();
    const trash = await repo.listTrash();
    const assets = await repo.listProjectAssets(baseline.projectId);
    const shared = await repo.listSharedAssets();
    const bytesUnchanged =
      kind !== "migration" || parameters.bytesUnchanged !== "no";
    zeroLoss =
      !resultOk &&
      afterOpen.value.revision === baseline.revision &&
      actualAfter === expectedBefore &&
      projects.ok &&
      projects.value.length === 1 &&
      projects.value[0]!.projectId === baseline.projectId &&
      trash.ok &&
      trash.value.length === 0 &&
      assets.ok &&
      assets.value.assets.length === 1 &&
      assets.value.assets[0]!.sha256 === baseline.assetSha &&
      (await sha256Hex(assets.value.assets[0]!.bytes)) === baseline.assetSha &&
      shared.ok &&
      shared.value.length === 1 &&
      shared.value[0]!.sha256 === baseline.assetSha &&
      shared.value[0]!.references?.projectCount === 1 &&
      shared.value[0]!.references?.trashCount === 0 &&
      bytesUnchanged;
  }

  return {
    round,
    seed,
    kind,
    parameters,
    operation,
    lastConfirmedRevision: baseline.revision,
    failureReturned: !resultOk,
    errorCode,
    expectedBefore,
    actualAfter,
    zeroLossWithinBoundary: zeroLoss,
    reproduction: `RS13_REPRO_SEED=${seed} pnpm --filter web exec vitest run src/storage/failureInjection.test.ts`,
  };
}

describe("RS13 K08 failure injection", () => {
  it("runs 100 seeded failure rounds with zero loss beyond the last confirmed revision", async () => {
    const reproSeed = process.env.RS13_REPRO_SEED;
    const rounds = reproSeed
      ? [((Number(reproSeed) - 0x5eed0000) >>> 0)]
      : Array.from({ length: 100 }, (_, index) => index);
    const results: RoundResult[] = [];
    for (const round of rounds) {
      results.push(await runRound(round));
    }

    for (const result of results) {
      const label = `round ${result.round} ${result.kind} ${JSON.stringify(result.parameters)}`;
      expect(result.failureReturned, label).toBe(true);
      expect(result.errorCode, label).not.toBeNull();
      expect(result.zeroLossWithinBoundary, label).toBe(true);
      expect(result.actualAfter, label).toBe(result.expectedBefore);
    }
    if (!reproSeed) {
      expect(results).toHaveLength(100);
      const kinds = new Set(results.map((result) => result.kind));
      expect(Array.from(kinds).sort()).toEqual([
        "asset",
        "checkpoint-index",
        "journal",
        "migration",
      ]);
    }

    const report = {
      generatedAt: new Date().toISOString(),
      baseCommit: "65236f3",
      command: reproSeed
        ? `RS13_REPRO_SEED=${reproSeed} pnpm --filter web exec vitest run src/storage/failureInjection.test.ts`
        : "pnpm --filter web exec vitest run src/storage/failureInjection.test.ts",
      totalRounds: results.length,
      passedRounds: results.filter((result) => result.zeroLossWithinBoundary).length,
      failedRounds: results.filter((result) => !result.zeroLossWithinBoundary).length,
      kinds: Array.from(new Set(results.map((result) => result.kind))).sort(),
      rounds: results,
    };
    const reportPath = process.env.RS13_REPORT_PATH;
    if (reportPath) {
      fs.mkdirSync(path.dirname(reportPath), { recursive: true });
      fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    }
  }, 120_000);
});
