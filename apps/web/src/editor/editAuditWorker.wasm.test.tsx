/**
 * AI13 off the main thread: the worker keeps the same document as the editor from the changes it is
 * sent, only the newest revision waits, the worker is closed with the editor, and without a worker the
 * audit is unavailable while editing goes on.
 */
import * as React from "react";
import fs from "node:fs";
import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { canonicalJson, parseId, type Document, type Node } from "@layouthero/core";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { AUDIT_CHUNK, auditMessages, createAuditHost, type AuditReply } from "./editAuditProtocol.ts";
import { hostFor, inProcessWorker, loadEngine, setup, wasmPath } from "./editAudit.fixture.tsx";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;
const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const runs = (worker: ReturnType<typeof inProcessWorker>) =>
  worker.received.flatMap((message) => (message.type === "run" ? [message] : []));

describe("edit audit messages", () => {
  const layer = (index: number): Node => ({
    id: parseId(`n${index}`), kind: "rect", name: `n${index}`, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: index, y: 0, width: 1, height: 1, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10, 10], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  });

  it("sends a large document in pieces and afterwards only what changed", () => {
    const { store } = setup();
    const base = store.getSnapshot() as Document;
    const nodes = Array.from({ length: AUDIT_CHUNK * 2 + 1 }, (_, i) => layer(i));
    const page = { ...base.manifest.pages[0]!, nodes, ordered_root_ids: nodes.map((node) => node.id) };
    const first: Document = { ...base, manifest: { ...base.manifest, pages: [page] } };
    const whole = auditMessages(null, first, 1, undefined);
    expect(whole.map((message) => (message.type === "nodes" ? message.nodes.length : message.type))).toEqual([
      AUDIT_CHUNK, AUDIT_CHUNK, 1, "run",
    ]);

    const moved = nodes.slice();
    moved[7] = { ...moved[7]!, geometry: { ...moved[7]!.geometry, x: 500 } };
    const second: Document = { ...first, manifest: { ...first.manifest, revision: 2, pages: [{ ...page, nodes: moved }] } };
    const delta = auditMessages(first, second, 2, undefined);
    expect(delta).toHaveLength(2);
    expect(delta[0]).toMatchObject({ type: "nodes", nodes: [{ id: { value: "n7" } }] });
    expect(delta[1]).not.toHaveProperty("tokens");
    expect((delta[1] as { pages: object[] }).pages[0]).not.toHaveProperty("order");
  });
});

withWasm("edit audit worker", () => {
  it("rebuilds the document through added, removed and reordered layers, and audits each state", async () => {
    const { store, tall } = setup();
    const replies: AuditReply[] = [];
    const engine = await loadEngine();
    const handle = createAuditHost((reply) => replies.push(reply), async () => engine);
    await handle({ type: "init", wasmUrl: "" });
    let previous: Document | null = null;
    let run = 0;
    const send = async () => {
      const next = store.getSnapshot() as Document;
      for (const message of auditMessages(previous, next, (run += 1), undefined)) await handle(structuredClone(message));
      previous = next;
      return replies[replies.length - 1]!;
    };
    const fresh = async () => {
      const out: AuditReply[] = [];
      const other = createAuditHost((reply) => out.push(reply), async () => engine);
      await other({ type: "init", wasmUrl: "" });
      for (const message of auditMessages(null, store.getDocument(), 1, undefined)) await other(message);
      return out[0]!;
    };
    const findings = (reply: AuditReply) =>
      reply.type === "result" ? reply.issues.map(({ evidence: _e, ...issue }) => canonicalJson(issue)).sort() : null;
    const apply = (operations: Parameters<typeof applyCanvasCommand>[1]["operations"]) => {
      const done = applyCanvasCommand(store, { expected_revision: store.getRevision(), operations });
      if (!done.ok) throw new Error(done.error.message);
    };

    await send();
    const steps = [
      () => void tall(),
      () => apply([{ kind: "DeleteNode", id: parseId("description") }]),
      () => void store.undo(),
      () => void store.redo(),
    ];
    for (const step of steps) {
      step();
      const reply = await send();
      expect(reply).toMatchObject({ type: "result", revision: store.getRevision() });
      expect(findings(reply)).toEqual(findings(await fresh()));
    }
    engine.dispose();
  });

  it("keeps one run in flight, sends only the newest revision after it and closes the worker", async () => {
    const { store, edit } = setup();
    const worker = inProcessWorker();
    const deliver = worker.postMessage.bind(worker);
    const held: Parameters<typeof deliver>[0][] = [];
    let hold = false;
    worker.postMessage = (message) => (hold && message.type !== "init" ? void held.push(message) : deliver(message));
    const { host, Host } = hostFor(store, vi.fn((batch) => applyCanvasCommand(store, batch)), () => worker);
    const view = render(<Host />);
    const toggle = screen.getByTestId("edit-audit-toggle");
    await waitFor(() => expect(toggle).toHaveTextContent(/: \d+$/), { timeout: 10_000 });

    hold = true;
    const change = async (height: number) => {
      act(() => {
        edit("header", { geometry: { x: 16, y: 20, width: 300, height, rotation: 0 } });
        host.rerender();
      });
      await wait(400);
    };
    await change(80);
    const inFlight = held.length;
    await change(81);
    await change(82);
    expect(held).toHaveLength(inFlight); // nothing more is sent while one run is out
    hold = false;
    held.forEach(deliver);
    await waitFor(() => expect(toggle).not.toHaveTextContent("sprawdzanie"), { timeout: 10_000 });
    const sent = runs(worker).map((message) => message.head.manifest.revision);
    expect(sent.slice(-2)).toEqual([store.getRevision() - 2, store.getRevision()]);

    view.unmount();
    expect(worker.terminated).toBe(true);
  }, 60_000);

  it("finishes when an edit lands while a document is still being sent", async () => {
    const { store, edit } = setup();
    const worker = inProcessWorker();
    const deliver = worker.postMessage.bind(worker);
    let edited = false;
    const { host, Host } = hostFor(store, vi.fn((batch) => applyCanvasCommand(store, batch)), () => worker);
    worker.postMessage = (message) => {
      deliver(message);
      if (edited || message.type !== "nodes") return;
      edited = true;
      // After the next piece of this send is scheduled.
      setTimeout(() => act(() => {
        edit("header", { geometry: { x: 16, y: 20, width: 300, height: 80, rotation: 0 } });
        host.rerender();
      }), 0);
    };
    // The next piece waits long enough for the edit to come first.
    const schedule = window.setTimeout.bind(window);
    const slow = vi.spyOn(window, "setTimeout").mockImplementation(((work: () => void, ms?: number) =>
      schedule(work, String(work).includes("this.send(") ? 100 : ms)) as typeof window.setTimeout);
    render(<Host />);
    await waitFor(() => expect(store.getRevision()).toBe(2), { timeout: 10_000 });
    await waitFor(() => expect(screen.getByTestId("edit-audit-toggle")).toHaveTextContent(/: \d+$/), { timeout: 10_000 });
    slow.mockRestore();
    expect(runs(worker).map((message) => message.head.manifest.revision)).toEqual([1, 2]);
  }, 60_000);

  it("is unavailable, and editing goes on, when the worker cannot start", async () => {
    const { store, tall } = setup();
    const { host, Host } = hostFor(store, vi.fn((batch) => applyCanvasCommand(store, batch)), () => {
      throw new Error("blocked");
    });
    render(<Host />);
    await waitFor(() => expect(screen.getByTestId("edit-audit-toggle")).toHaveTextContent("niedostępny"), { timeout: 10_000 });
    act(() => {
      tall();
      host.rerender();
    });
    expect(store.getRevision()).toBe(2);
  }, 60_000);

  // A worker whose file cannot be loaded, as in a browser that lost the network: the label says so, nothing hangs,
  // and the next edit tries with a new worker.
  it("tries again with a new worker at the next edit when the worker could not be loaded", async () => {
    const { store, tall } = setup();
    const workers: Array<ReturnType<typeof inProcessWorker>> = [];
    const create = () => {
      const worker = inProcessWorker();
      if (workers.length === 0) worker.postMessage = () => void setTimeout(() => worker.onerror?.(new Event("error")), 0);
      workers.push(worker);
      return worker;
    };
    const { host, Host } = hostFor(store, vi.fn((batch) => applyCanvasCommand(store, batch)), create);
    render(<Host />);
    const toggle = screen.getByTestId("edit-audit-toggle");
    await waitFor(() => expect(toggle).toHaveTextContent("niedostępny"), { timeout: 10_000 });
    await wait(400);
    // It does not go on trying by itself.
    expect(workers).toHaveLength(1);
    expect(workers[0]!.terminated).toBe(true);
    act(() => {
      tall();
      host.rerender();
    });
    await waitFor(() => expect(toggle).toHaveTextContent(/: \d+$/), { timeout: 10_000 });
    expect(workers).toHaveLength(2);
  }, 60_000);
});
