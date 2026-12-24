// RS18 — atomic desktop save. Writes docs/production-plan/evidence/RS18/rs18-matrix.json
// only when RS18_MATRIX_PATH is set.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { fromJson, toJson } from "@layouthero/core";
import {
  FaultInjectingMemoryFs,
  atomicSave,
  createAtomicLocalFilePort,
  createLocalFileAccess,
  discardRecoveredTemp,
  documentJsonVerifier,
  nodeAtomicFs,
  openFileBackedHostSession,
  promoteRecoveredTemp,
  recoverAfterInterruption,
  resolveExternalChange,
  sha256Bytes,
  tempPathFor,
  type FaultMode,
} from "./index";
import { makeRsDocumentJson } from "./rsTestDocuments";

const enc = new TextEncoder();
const A = enc.encode(makeRsDocumentJson("version A", 20));
const B = enc.encode(makeRsDocumentJson("version B", 80));
const TARGET = "/proj/design.lhproj";
const matrix: Array<Record<string, unknown>> = [];

function memWithA(): FaultInjectingMemoryFs {
  const memory = new FaultInjectingMemoryFs();
  memory.seed(TARGET, A);
  return memory;
}

describe("RS18 save steps and external-change detection", () => {
  it("replaces A by B through a temp file next to the target and leaves no temp behind", () => {
    const memory = memWithA();
    memory.failAt(null); // resets and starts the operation trace
    const result = atomicSave(memory, TARGET, B, { baseSha256: sha256Bytes(A), verify: documentJsonVerifier });
    expect(result).toMatchObject({ ok: true, sha256: sha256Bytes(B), dirSynced: true });
    expect(memory.readFile(TARGET)).toEqual(B);
    expect(memory.list("/proj")).toEqual(["design.lhproj"]);
    expect(memory.trace.map((entry) => entry.split(":")[0])).toEqual(["writeFile", "fsync", "rename", "syncDir"]);
  });

  it("rejects invalid content before writing anything", () => {
    const memory = memWithA();
    const result = atomicSave(memory, TARGET, enc.encode("{not json"), { verify: documentJsonVerifier });
    expect(result).toMatchObject({ ok: false, code: "VERIFY_FAILED" });
    expect(memory.readFile(TARGET)).toEqual(A);
    expect(memory.list("/proj")).toEqual(["design.lhproj"]);
  });

  it("detects an external change, keeps both versions untouched and offers three choices", () => {
    const memory = memWithA();
    const external = enc.encode(makeRsDocumentJson("edited elsewhere", 5));
    memory.seed(TARGET, external);
    const result = atomicSave(memory, TARGET, B, { baseSha256: sha256Bytes(A), verify: documentJsonVerifier });
    expect(result).toMatchObject({
      ok: false,
      code: "EXTERNAL_CHANGE",
      currentSha256: sha256Bytes(external),
      choices: ["keep-mine", "keep-theirs", "save-copy"],
    });
    expect(memory.readFile(TARGET)).toEqual(external);
    expect(memory.list("/proj")).toEqual(["design.lhproj"]);
    matrix.push({ case: "external-change", result: "EXTERNAL_CHANGE", targetUnchanged: true });
  });

  it("applies each explicit choice: keep-theirs, save-copy (twice, never overwriting) and keep-mine", () => {
    const memory = memWithA();
    const external = enc.encode(makeRsDocumentJson("edited elsewhere", 5));
    memory.seed(TARGET, external);

    const theirs = resolveExternalChange(memory, TARGET, B, "keep-theirs", { verify: documentJsonVerifier });
    expect(theirs).toMatchObject({ ok: true, action: "adopted-external", sha256: sha256Bytes(external) });
    expect(memory.readFile(TARGET)).toEqual(external);

    const copy1 = resolveExternalChange(memory, TARGET, B, "save-copy", { verify: documentJsonVerifier });
    const copy2 = resolveExternalChange(memory, TARGET, B, "save-copy", { verify: documentJsonVerifier });
    expect(copy1).toMatchObject({ ok: true, action: "saved-copy", copyPath: "/proj/design (copy 1).lhproj" });
    expect(copy2).toMatchObject({ ok: true, action: "saved-copy", copyPath: "/proj/design (copy 2).lhproj" });
    expect(memory.readFile(TARGET)).toEqual(external);
    expect(memory.readFile("/proj/design (copy 1).lhproj")).toEqual(B);

    const mine = resolveExternalChange(memory, TARGET, B, "keep-mine", { verify: documentJsonVerifier });
    expect(mine).toMatchObject({ ok: true, action: "overwrote-external", sha256: sha256Bytes(B) });
    expect(memory.readFile(TARGET)).toEqual(B);
  });

  it("is idempotent when an earlier attempt already committed the same bytes", () => {
    const memory = memWithA();
    memory.seed(TARGET, B);
    const result = atomicSave(memory, TARGET, B, { baseSha256: sha256Bytes(A) });
    expect(result).toMatchObject({ ok: true, alreadyApplied: true });
  });
});

describe("RS18 disconnect at every step leaves complete version A or B", () => {
  for (const mode of ["throw", "torn-write"] as FaultMode[]) {
    it(`mode ${mode}: every interruption point, recovery, then retry`, () => {
      const probe = memWithA();
      probe.failAt(null);
      expect(atomicSave(probe, TARGET, B, { baseSha256: sha256Bytes(A) }).ok).toBe(true);
      const steps = probe.mutatingOperations();
      expect(steps).toBeGreaterThanOrEqual(4);

      for (let step = 1; step <= steps; step += 1) {
        const memory = memWithA();
        memory.failAt(step, mode);
        const result = atomicSave(memory, TARGET, B, { baseSha256: sha256Bytes(A), verify: documentJsonVerifier });
        const operation = memory.trace[step - 1]!;
        memory.reconnect();

        const onDisk = memory.readFile(TARGET)!;
        const digest = sha256Bytes(onDisk);
        const isA = digest === sha256Bytes(A);
        const isB = digest === sha256Bytes(B);
        // Complete A or complete B, never a mix; and it parses as a document.
        expect(isA || isB).toBe(true);
        expect(() => fromJson(new TextDecoder().decode(onDisk))).not.toThrow();

        const report = recoverAfterInterruption(memory, TARGET, { verify: documentJsonVerifier });
        expect(report.target.valid).toBe(true);
        expect(report.target.sha256).toBe(digest);
        expect(memory.list("/proj").filter((name) => name.endsWith(".lhsave"))).toEqual(
          report.completeTemps.map((entry) => entry.path.split("/").pop()),
        );
        for (const temp of report.completeTemps) {
          expect(temp.sha256).toBe(sha256Bytes(B));
          discardRecoveredTemp(memory, temp.path);
        }
        expect(memory.list("/proj")).toEqual(["design.lhproj"]);

        const retry = atomicSave(memory, TARGET, B, { baseSha256: digest, verify: documentJsonVerifier });
        expect(retry.ok).toBe(true);
        expect(memory.readFile(TARGET)).toEqual(B);

        matrix.push({
          case: "disconnect",
          mode,
          step,
          interruptedOperation: operation,
          saveResult: result.ok ? "ok" : result.code,
          onDiskAfterInterruption: isA ? "A" : "B",
          completeTempFound: report.completeTemps.length,
          partialTempRemoved: report.removedTemps.length,
          retryOk: true,
        });
      }
    });
  }

  it("control: a naive in-place write torn by the same fault leaves a file that is neither A nor B", () => {
    const memory = memWithA();
    memory.failAt(1, "torn-write");
    expect(() => memory.writeFile(TARGET, B)).toThrow();
    memory.reconnect();
    const digest = sha256Bytes(memory.readFile(TARGET)!);
    expect(digest === sha256Bytes(A) || digest === sha256Bytes(B)).toBe(false);
    expect(documentJsonVerifier(memory.readFile(TARGET)!)).not.toBeNull();
    matrix.push({ case: "control-naive-in-place-write", torn: true, onDisk: "neither A nor B, fails validation" });
  });

  it("promotes a complete temp left before rename and refuses a corrupt one", () => {
    const memory = memWithA();
    memory.failAt(3, "throw"); // writeFile, fsync, rename
    atomicSave(memory, TARGET, B, { baseSha256: sha256Bytes(A) });
    memory.reconnect();
    const report = recoverAfterInterruption(memory, TARGET, { verify: documentJsonVerifier });
    expect(report.completeTemps).toHaveLength(1);
    const promoted = promoteRecoveredTemp(memory, TARGET, report.completeTemps[0]!.path, {
      verify: documentJsonVerifier,
    });
    expect(promoted.ok).toBe(true);
    expect(memory.readFile(TARGET)).toEqual(B);

    const corrupt = tempPathFor(TARGET, sha256Bytes(B));
    memory.seed(corrupt, B.slice(0, 40));
    const again = recoverAfterInterruption(memory, TARGET, { verify: documentJsonVerifier });
    expect(again.completeTemps).toEqual([]);
    expect(again.removedTemps).toEqual([corrupt]);
    expect(memory.list("/proj")).toEqual(["design.lhproj"]);
  });
});

describe("RS18 real filesystem (node:fs on the test host)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rs18-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("saves atomically, detects an external edit and recovers a leftover partial temp", () => {
    const target = path.join(dir, "real.lhproj");
    fs.writeFileSync(target, A);
    expect(atomicSave(nodeAtomicFs, target, B, { baseSha256: sha256Bytes(A), verify: documentJsonVerifier }).ok).toBe(
      true,
    );
    expect(fs.readFileSync(target)).toEqual(Buffer.from(B));
    expect(fs.readdirSync(dir)).toEqual(["real.lhproj"]);

    const external = enc.encode(makeRsDocumentJson("external", 1));
    fs.writeFileSync(target, external);
    const conflict = atomicSave(nodeAtomicFs, target, A, { baseSha256: sha256Bytes(B) });
    expect(conflict).toMatchObject({ ok: false, code: "EXTERNAL_CHANGE" });
    expect(fs.readFileSync(target)).toEqual(Buffer.from(external));

    // Simulate a crashed earlier process: truncated temp file left beside the target.
    fs.writeFileSync(path.join(dir, tempPathFor("real.lhproj", sha256Bytes(B))), B.slice(0, 30));
    const report = recoverAfterInterruption(nodeAtomicFs, target, { verify: documentJsonVerifier });
    expect(report.target.valid).toBe(true);
    expect(report.removedTemps).toHaveLength(1);
    expect(fs.readdirSync(dir)).toEqual(["real.lhproj"]);
    matrix.push({ case: "real-fs", platform: process.platform, saved: true, externalChange: "EXTERNAL_CHANGE", staleTempRemoved: true });
  });
});

describe("RS18 host session integration", () => {
  it("keeps the on-disk file complete across a failed draft save and retries after reconnect", () => {
    const memory = new FaultInjectingMemoryFs();
    memory.seed(TARGET, A);
    const port = createAtomicLocalFilePort(memory);
    const files = createLocalFileAccess({ files: port, permissionGranted: true });
    const opened = openFileBackedHostSession({ projectId: "proj-rs", filePath: TARGET, files });
    expect(opened.ok).toBe(true);
    const session = opened.detail!.session;
    expect(session.readDocument().manifest.title).toBe("version A");

    memory.failAt(2, "torn-write"); // fsync of temp fails
    const op = {
      kind: "UpdateNode" as const,
      id: { value: "box-1" },
      patch: { geometry: { x: 99, y: 24, width: 120, height: 64, rotation: 0 } },
    };
    const edited = session.edit([op]);
    expect(edited).toMatchObject({ ok: true, detail: { saved: false } });
    memory.reconnect();
    expect(fromJson(new TextDecoder().decode(memory.readFile(TARGET)!)).manifest.title).toBe("version A");
    expect(session.status().saved).toBe(false);

    const retry = session.saveDraft();
    expect(retry.ok).toBe(true);
    const saved = fromJson(new TextDecoder().decode(memory.readFile(TARGET)!));
    expect(saved.manifest.pages[0]!.nodes.find((n) => n.id.value === "box-1")!.geometry.x).toBe(99);
    expect(toJson(saved)).toBe(toJson(session.readDocument()));
    expect(memory.list("/proj")).toEqual(["design.lhproj"]);
  });

  it("refuses a draft save over an externally changed file and preserves the draft", () => {
    const memory = new FaultInjectingMemoryFs();
    memory.seed(TARGET, A);
    const files = createLocalFileAccess({ files: createAtomicLocalFilePort(memory), permissionGranted: true });
    const opened = openFileBackedHostSession({ projectId: "proj-rs", filePath: TARGET, files });
    const session = opened.detail!.session;
    const external = enc.encode(makeRsDocumentJson("external", 3));
    memory.seed(TARGET, external);
    const edited = session.edit([
      { kind: "UpdateNode", id: { value: "box-1" }, patch: { name: "renamed" } },
    ]);
    expect(edited).toMatchObject({ ok: true, detail: { saved: false } });
    expect(session.status().lastError).toContain("EXTERNAL_CHANGE");
    expect(memory.readFile(TARGET)).toEqual(external);
    expect(session.status().revision).toBe(2);
  });
});

afterAll(() => {
  const out = process.env.RS18_MATRIX_PATH;
  if (!out) return;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(
    out,
    `${JSON.stringify(
      {
        card: "RS18",
        host: { node: process.version, platform: process.platform, arch: process.arch },
        note: "Disconnect is simulated by FaultInjectingMemoryFs; real-fs row uses node:fs on the test host only.",
        rows: matrix,
      },
      null,
      2,
    )}\n`,
  );
});
