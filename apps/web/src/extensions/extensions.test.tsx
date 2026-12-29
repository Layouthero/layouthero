// SE15 / M9-01.01: the decisions around an extension. Its isolation is tested in a real browser (extensions.browser.test.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ExtensionManifest } from "@layouthero/platform/src/extensions.ts";
import type { LocalProject } from "../components/LocalProjectContext.ts";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { ExtensionsPanel, checkProposal, summarize } from "./ExtensionsPanel.tsx";
import { EXTENSION_RULES_KEY, buildRegistry, readInstalled, readRules, refreshRules, writeInstalled } from "./extensionStore.ts";
import { SAMPLE_EXTENSION } from "./sample.ts";

const manifest = SAMPLE_EXTENSION.manifest as ExtensionManifest;
const list = (revision: number, entries: unknown[] = []) => ({ schema: "layouthero-extension-revocation-v1", revision, issuedAt: "2026-01-01T00:00:00.000Z", entries });
const withdrawn = { id: "r1", extensionId: manifest.id, version: manifest.version, reason: "test", revokedAt: "2026-01-01T00:00:00.000Z", revokedBy: "maintainer" };
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as unknown as typeof fetch;
const installed = { id: manifest.id, version: manifest.version, granted: ["project:read" as const], enabled: true };

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps the last good rules when the server has none, broken or older ones", async () => {
  expect((await refreshRules(answer(list(3, [withdrawn]))))?.list.revision).toBe(3);
  const kept = window.localStorage.getItem(EXTENSION_RULES_KEY);
  for (const bad of [answer(list(2)), answer("<!doctype html>"), answer(list(4), 500), answer({ ...list(4), entries: [{}] }), answer(" ".repeat(300_000))]) {
    expect(await refreshRules(bad)).toBeNull();
    expect(window.localStorage.getItem(EXTENSION_RULES_KEY)).toBe(kept);
  }
});

it("gives new permissions only with rules checked now, and keeps earlier ones", async () => {
  const fresh = await refreshRules(answer(list(1)));
  const online = buildRegistry("p", manifest, installed, fresh, true);
  expect(online.grant(manifest.id, "ui:panel", "me").ok).toBe(true);
  const day = 24 * 60 * 60 * 1000;
  const old = { ...fresh!, checkedAt: new Date(Date.now() - 2 * day).toISOString() };
  for (const [rules, isOnline, code] of [[fresh, false, "OFFLINE_TRUST_CHECK_REQUIRED"], [old, true, "TRUST_RULES_STALE"], [null, true, "TRUST_RULES_STALE"]] as const) {
    const registry = buildRegistry("p", manifest, installed, rules, isOnline);
    expect(registry.grant(manifest.id, "project:propose", "me")).toMatchObject({ ok: false, code });
    expect(registry.granted(manifest.id)).toEqual(["project:read"]);
  }
});

it("a withdrawn version has no permissions, whatever the browser stored", async () => {
  const rules = await refreshRules(answer(list(2, [withdrawn])));
  const registry = buildRegistry("p", manifest, installed, rules, true);
  expect(registry.granted(manifest.id)).toEqual([]);
  expect(registry.can(manifest.id, "project:read")).toBe(false);
  expect(registry.grant(manifest.id, "project:read", "me")).toMatchObject({ ok: false, code: "VERSION_REVOKED" });
});

it("reads only known permissions from storage, per project", () => {
  writeInstalled("a", { ...installed, granted: ["project:read", "files:write" as never] });
  expect(readInstalled("a")?.granted).toEqual(["project:read"]);
  expect(readInstalled("b")).toBeNull();
  expect(readInstalled("constructor")).toBeNull();
  writeInstalled("a", null);
  expect(readInstalled("a")).toBeNull();
  window.localStorage.setItem(EXTENSION_RULES_KEY, "{");
  expect(readRules()).toBeNull();
});

it("does not show private layers and refuses a proposal that touches them or more than layers", () => {
  const document = makeInspectDocument();
  document.manifest.pages[0]!.nodes[1]!.semantic_role = "private";
  expect(summarize("p", document).nodes.map((node) => node.id)).toEqual(["frame-1", "node-10", "text.a:b"]);
  const rename = (id: string, name = "New") => ({ kind: "UpdateNode", id: { value: id }, patch: { name } });
  expect(checkProposal(document, [rename("node-10")])?.rows).toEqual([{ kind: "changed", name: "Podtytuł", property: "name", before: "Podtytuł", after: "New" }]);
  expect(checkProposal(document, [rename("node-1")])).toBeNull();
  expect(checkProposal(document, [rename("node-10"), rename("node-1")])).toBeNull();
  expect(checkProposal(document, [rename("missing")])).toBeNull();
  // A move to another page is not a change of a layer: the rows would not say it, and it could take a private one along.
  document.manifest.pages.push({ id: { value: "other" }, name: "Other", nodes: [], ordered_root_ids: [] });
  expect(checkProposal(document, [rename("node-10"), { kind: "MoveNodeToPage", id: { value: "node-10" }, page_id: { value: "other" } }])).toBeNull();
  expect(checkProposal(document, [{ kind: "DeleteEverything" }])).toBeNull();
  expect(checkProposal(document, "rename")).toBeNull();
  expect(checkProposal(document, [])).toBeNull();
});

it("says nothing about a variable on the appearance of a private layer and refuses to bind one there", () => {
  const document = makeInspectDocument();
  const ink = { r: 1, g: 2, b: 3, a: 255 };
  document.tokens.push({ id: { value: "salary-ink" }, name: "salary-ink", kind: { kind: "color" }, value: ink, alias: null });
  const nodes = document.manifest.pages[0]!.nodes;
  for (const node of nodes) node.surface = { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: ink } }] };
  nodes[1]!.semantic_role = "private";
  nodes[1]!.surface!.fills![0]!.paint = { kind: "solid", color: ink, color_token: "salary-ink" };
  expect(JSON.stringify(summarize("p", document))).not.toContain("salary-ink");
  const bind = (node: string) => ({ kind: "BindItemToken", node_id: { value: node }, list: "fills", item: "f", property: "color", token_id: { value: "salary-ink" } });
  expect(checkProposal(document, [bind("node-1")])).toBeNull();
  expect(checkProposal(document, [bind("node-10")])).not.toBeNull();
});

const project = { opened: { projectId: "p" }, session: {}, commands: {} } as unknown as LocalProject;

it("without a connection it shows the age of the rules and blocks installing", async () => {
  await refreshRules(answer(list(1)));
  const stored = JSON.parse(window.localStorage.getItem(EXTENSION_RULES_KEY)!);
  window.localStorage.setItem(EXTENSION_RULES_KEY, JSON.stringify({ ...stored, checkedAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString() }));
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  render(<ExtensionsPanel project={project} document={makeInspectDocument()} onDocumentChange={() => undefined} />);
  await screen.findByTestId("extension-rules-blocked");
  expect(screen.getByTestId("extension-rules").textContent).toContain("3 godziny temu");
  expect((screen.getByRole("button", { name: "Zainstaluj w tym projekcie" }) as HTMLButtonElement).disabled).toBe(true);
  for (const box of screen.getAllByRole("checkbox")) expect((box as HTMLInputElement).disabled).toBe(true);
});

it("refuses an extension for another API version before anything of it runs", async () => {
  vi.stubGlobal("fetch", answer(list(1)));
  writeInstalled("p", installed);
  render(<ExtensionsPanel project={project} document={makeInspectDocument()} onDocumentChange={() => undefined} extension={{ ...SAMPLE_EXTENSION, manifest: { ...manifest, apiVersion: "2.0.0" } }} />);
  await waitFor(() => expect(screen.getByTestId("extension-unsupported")).toBeTruthy());
  expect(screen.queryByRole("button")).toBeNull();
  expect(document.querySelector("iframe")).toBeNull();
});
