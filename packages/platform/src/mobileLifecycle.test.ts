// RS20 — mobile interruption and restore. Writes docs/production-plan/evidence/RS20/rs20-matrix.json
// only when RS20_MATRIX_PATH is set. Pure logic; no device, OS lifecycle or app store is involved.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { toJson } from "@layouthero/core";
import {
  MemoryCheckpointPort,
  createMobileEditSession,
  restoreMobileEditSession,
  type MobileEditSession,
} from "./index";
import { makeRsDocument } from "./rsTestDocuments";

const rows: Array<Record<string, unknown>> = [];

function freshSession(port = new MemoryCheckpointPort()): { port: MemoryCheckpointPort; session: MobileEditSession } {
  return { port, session: createMobileEditSession({ document: makeRsDocument("mobile"), port }) };
}

function stroke(session: MobileEditSession, id: string, x: number, y: number): void {
  expect(session.penBegin(id, 1, { x, y }).ok).toBe(true);
  expect(session.penMove(id, { x: x + 3, y: y + 3 }).ok).toBe(true);
  expect(session.penEnd(id).ok).toBe(true);
}

function restore(port: MemoryCheckpointPort): { session: MobileEditSession; info: ReturnType<typeof infoOf> } {
  const restored = restoreMobileEditSession(port);
  if (!restored.ok) throw new Error(restored.reason);
  return { session: restored.detail.session, info: restored.detail.info };
}
const infoOf = () => ({ generation: 0, revision: 0, activePageId: "", activePageFallback: false, invalidSlots: [] as string[] });

function boxX(session: MobileEditSession, pageIndex: number, nodeId: string): number {
  return session.readDocument().manifest.pages[pageIndex]!.nodes.find((n) => n.id.value === nodeId)!.geometry.x;
}

describe("RS20 sleep, discard and resume", () => {
  it("restores the persisted revision, active page, camera, undo cursor and path after background + process kill", () => {
    const { port, session } = freshSession();
    expect(session.moveNodeBy("box-1", 10, 0)).toMatchObject({ ok: true, detail: { persisted: true } });
    expect(session.moveNodeBy("box-2", 5, 0)).toMatchObject({ ok: true });
    expect(session.setActivePage("page-2").ok).toBe(true);
    expect(session.applyCamera({ kind: "pinch", scale: 1.5 }).ok).toBe(true);
    stroke(session, "s1", 10, 10);
    stroke(session, "s2", 40, 40);
    const before = session.status();
    const docBefore = toJson(session.readDocument());
    const pathsBefore = session.paths();
    expect(before).toMatchObject({ revision: 3, persistedRevision: 3, pathCount: 1, openPathAnchors: 2 });

    // Third stroke is still in flight when the app goes to the background.
    expect(session.penBegin("s3", 1, { x: 70, y: 70 }).ok).toBe(true);
    expect(session.penMove("s3", { x: 75, y: 75 }).ok).toBe(true);
    expect(session.lifecycle("background")).toEqual({ cancelledGesture: "s3", persisted: true });

    // Process is killed: the old object is dropped and only the durable slots remain.
    const restored = restore(port);
    const after = restored.session.status();
    expect(restored.info).toMatchObject({ revision: 3, activePageId: "page-2", activePageFallback: false, invalidSlots: [] });
    expect(after).toMatchObject({ revision: 3, persistedRevision: 3, activePageId: "page-2", gestureActive: false, pathCount: 1, openPathAnchors: 2 });
    expect(after.viewport.zoom).toBeCloseTo(1.5, 5);
    expect(toJson(restored.session.readDocument())).toBe(docBefore);
    expect(restored.session.paths()).toEqual(pathsBefore);

    // Late pointer-up for the interrupted stroke does nothing.
    expect(restored.session.penEnd("s3")).toMatchObject({ ok: false, code: "NO_ACTIVE_GESTURE" });
    expect(restored.session.status().pathCount).toBe(1);
    expect(restored.session.status().openPathAnchors).toBe(2);

    // Undo history survived; a new stroke extends the same path.
    expect(restored.session.undo()).toMatchObject({ ok: true, detail: { revision: 4 } });
    expect(boxX(restored.session, 1, "box-2")).toBe(60);
    stroke(restored.session, "s4", 90, 90);
    expect(restored.session.status()).toMatchObject({ pathCount: 1, openPathAnchors: 3 });
    rows.push({
      case: "background-then-kill",
      revisionBefore: before.revision,
      revisionAfter: after.revision,
      activePage: after.activePageId,
      zoomAfter: after.viewport.zoom,
      pathsBefore: before.pathCount,
      pathsAfter: after.pathCount,
      interruptedStrokeCommitted: false,
      lateStrokeEnd: "NO_ACTIVE_GESTURE",
      undoAfterRestore: "ok",
    });
  });

  it("does not depend on any close event: a kill with no lifecycle callback keeps every committed edit", () => {
    const { port, session } = freshSession();
    session.moveNodeBy("box-1", 7, 0);
    session.setActivePage("page-2");
    stroke(session, "k1", 5, 5);
    session.penBegin("k2", 1, { x: 9, y: 9 });
    // no lifecycle() call at all
    const { session: restored, info } = restore(port);
    expect(info.activePageId).toBe("page-2");
    expect(boxX(restored, 0, "box-1")).toBe(27);
    expect(restored.status()).toMatchObject({ gestureActive: false, pathCount: 1, openPathAnchors: 1 });
    rows.push({ case: "kill-without-lifecycle-event", editsKept: true, gestureKept: false, pathsAfter: 1 });
  });

  it("rotation and pointer-cancel cancel the gesture without touching the document or a second path", () => {
    const { session } = freshSession();
    stroke(session, "r1", 1, 1);
    const doc = toJson(session.readDocument());
    for (const event of ["orientation-change", "pointer-cancel", "memory-warning", "freeze"] as const) {
      session.penBegin(`partial-${event}`, 1, { x: 20, y: 20 });
      session.penMove(`partial-${event}`, { x: 25, y: 25 });
      expect(session.lifecycle(event).cancelledGesture).toBe(`partial-${event}`);
      expect(session.penEnd(`partial-${event}`)).toMatchObject({ ok: false, code: "NO_ACTIVE_GESTURE" });
    }
    expect(toJson(session.readDocument())).toBe(doc);
    expect(session.status()).toMatchObject({ pathCount: 1, openPathAnchors: 1, gestureActive: false });
    rows.push({ case: "rotation-cancel-memory-freeze", events: 4, pathsAfter: 1, documentChanged: false });
  });

  it("refuses a duplicate pointer-up and a reused stroke id after commit (no second path or anchor)", () => {
    const { port, session } = freshSession();
    stroke(session, "d1", 3, 3);
    expect(session.penEnd("d1")).toMatchObject({ ok: false, code: "STROKE_ALREADY_COMMITTED" });
    expect(session.penBegin("d1", 1, { x: 9, y: 9 })).toMatchObject({ ok: false, code: "STROKE_ALREADY_COMMITTED" });
    // Same after restore: committed stroke ids are part of the checkpoint.
    const restored = restore(port).session;
    expect(restored.penBegin("d1", 1, { x: 9, y: 9 })).toMatchObject({ ok: false, code: "STROKE_ALREADY_COMMITTED" });
    expect(restored.status()).toMatchObject({ pathCount: 1, openPathAnchors: 1 });
    rows.push({ case: "duplicate-pointer-up", result: "STROKE_ALREADY_COMMITTED", anchorsAfter: 1, pathsAfter: 1 });
  });

  it("discard persists first, then refuses edits until a restore", () => {
    const { port, session } = freshSession();
    session.moveNodeBy("box-1", 4, 0);
    expect(session.lifecycle("discard").persisted).toBe(true);
    expect(session.moveNodeBy("box-1", 4, 0)).toMatchObject({ ok: false, code: "SESSION_DISCARDED" });
    expect(session.penBegin("x", 1, { x: 0, y: 0 })).toMatchObject({ ok: false, code: "SESSION_DISCARDED" });
    expect(boxX(restore(port).session, 0, "box-1")).toBe(24);
  });
});

describe("RS20 damaged checkpoints", () => {
  it("a torn write keeps the older complete slot: restore returns the previous revision", () => {
    const { port, session } = freshSession();
    session.moveNodeBy("box-1", 10, 0); // revision 2 persisted
    port.failNextWrite("torn");
    const failed = session.moveNodeBy("box-1", 10, 0); // revision 3, write torn
    expect(failed).toMatchObject({ ok: true, detail: { revision: 3, persisted: false } });
    expect(session.status()).toMatchObject({ revision: 3, persistedRevision: 2 });
    expect(session.status().lastPersistError).toContain("interrupted");

    const { session: restored, info } = restore(port);
    expect(info.revision).toBe(2);
    expect(info.invalidSlots).toHaveLength(1);
    expect(boxX(restored, 0, "box-1")).toBe(30);
    // A later successful write makes the new state durable again.
    expect(session.moveNodeBy("box-1", 0, 0).ok).toBe(true);
    rows.push({ case: "torn-checkpoint-write", persistedRevisionAfterTear: 2, restoredRevision: info.revision, invalidSlots: info.invalidSlots.length });
  });

  it("both slots unreadable gives an explicit error instead of an empty document", () => {
    const { port } = freshSession();
    port.corrupt("a", "{broken");
    port.corrupt("b", "also broken");
    expect(restoreMobileEditSession(port)).toMatchObject({ ok: false, code: "NO_VALID_CHECKPOINT" });
    expect(restoreMobileEditSession(new MemoryCheckpointPort())).toMatchObject({ ok: false, code: "NO_VALID_CHECKPOINT" });
  });

  it("a tampered slot (wrong checksum) is skipped; a missing active page falls back to the first page", () => {
    const { port, session } = freshSession();
    session.setActivePage("page-2");
    session.moveNodeBy("box-1", 1, 0);
    const newest = [port.read("a"), port.read("b")]
      .map((raw) => (raw ? (JSON.parse(raw) as { body: string; sha256: string }) : null))
      .filter((r): r is { body: string; sha256: string } => r !== null)
      .sort((x, y) => (JSON.parse(y.body).generation as number) - (JSON.parse(x.body).generation as number))[0]!;
    const slot = JSON.parse(port.read("a")!).body === newest.body ? "a" : "b";
    port.corrupt(slot, JSON.stringify({ body: newest.body.replace("page-2", "page-9"), sha256: newest.sha256 }));
    const skipped = restore(port);
    expect(skipped.info.invalidSlots).toEqual([slot]);

    const body = newest.body.replace("\"activePageId\":\"page-2\"", "\"activePageId\":\"page-9\"");
    port.corrupt(slot, JSON.stringify({ body, sha256: createHash("sha256").update(body, "utf8").digest("hex") }));
    const fallback = restore(port);
    expect(fallback.info).toMatchObject({ activePageId: "page-1", activePageFallback: true });
    rows.push({ case: "tampered-slot-skipped", skippedSlot: slot, restoredFromOlder: true });
    rows.push({ case: "missing-active-page", fallbackPage: fallback.info.activePageId, activePageFallback: true });
  });
});

afterAll(() => {
  const out = process.env.RS20_MATRIX_PATH;
  if (!out) return;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(
    out,
    `${JSON.stringify(
      {
        card: "RS20",
        host: { node: process.version, platform: process.platform, arch: process.arch },
        note: "Simulated lifecycle events over an in-memory two-slot checkpoint port. No phone, tablet, OS or store was involved.",
        rows,
      },
      null,
      2,
    )}\n`,
  );
});
