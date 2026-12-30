// AI02: frame A next to a private B, with a private layer inside A. The serialized request, the shown
// preview and the thumbnail carry nothing of either, and the shown text is the text that is sent.
import * as React from "react";
import { pl } from "../i18n/pl.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import type { RustRenderer } from "@layouthero/renderer";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { runAiProposal } from "./aiPipeline.ts";
import { TEST_PROFILE, installFakeAi, resetFakeAi } from "./aiTest.fixture.ts";

const node = (id: string, parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: `name-${id}`, parent_id: parent ? parseId(parent) : null, children: [], visible: true,
  locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null,
  component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const doc = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-a"), parseId("frame-b")],
      nodes: [
        node("frame-a", null, { children: [parseId("secret-inside")] }),
        node("secret-inside", "frame-a", { semantic_role: "confidential", children: [parseId("deep")] }),
        node("deep", "secret-inside", { kind: "text", text: { characters: "SECRET deep text", font_size: 12, font_id: "inter-regular-4.0" } }),
        node("frame-b", null, { semantic_role: "private" }),
      ],
    }],
  },
  tokens: [],
  components: [],
});
const LEAKS = ["frame-b", "secret-inside", "name-deep", "SECRET"];

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  resetFakeAi();
});

describe("request preview", () => {
  it("shows the sent request byte for byte and draws only the included layers", async () => {
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "s", operations: [] }));
    const drawn: string[][] = [];
    const renderer = {
      projectShapes: (document: Document, width: number, height: number) => {
        drawn.push(document.manifest.pages.flatMap((page) => page.nodes.map((entry) => entry.id.value)));
        return { width, height, png: new Uint8Array([1]), nodes: [] };
      },
      dispose: () => {},
    } as unknown as RustRenderer;
    render(
      <MemoryRouter>
        <AiAssistDock document={doc()} selection={["frame-a"]} canEdit onClose={() => {}} loadRenderer={async () => renderer} />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: pl["ai.dock.brief"] }), { target: { value: "Tidy up" } });
    const details = screen.getByTestId("ai-request-preview") as HTMLDetailsElement;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(details.querySelector("summary")).toHaveTextContent("Dokładny tekst wysyłany do modelu");
    const shown = (await screen.findByTestId("ai-request-user")).textContent!;
    await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
    expect(drawn.at(-1)).toEqual(["frame-a"]);

    fireEvent.click(screen.getByRole("button", { name: /Zaproponuj|Propose|Uruchom|Run/ }));
    await waitFor(() => expect(provider.calls).toHaveLength(1));
    expect(provider.calls[0]!.prompt).toBe(shown);
    const serialized = JSON.stringify(provider.calls[0]);
    for (const leak of LEAKS) expect(serialized).not.toContain(leak);
  });

  it("lists the design tokens of the request by name, type and value", async () => {
    const token = (id: string, name: string) => ({ id: parseId(id), name, kind: { kind: "color" as const }, value: { r: 16, g: 185, b: 129, a: 255 }, alias: null });
    const document = doc();
    document.tokens = [
      token("accent", "brand.accent"), token("secret-token", "SECRET.token"),
      { id: parseId("visible"), name: "Settings enabled", kind: { kind: "boolean" }, value: false, alias: null },
    ];
    document.manifest.pages[0]!.nodes[3]!.token_bindings = { fill: parseId("secret-token") };
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "s", operations: [] }));
    render(
      <MemoryRouter>
        <AiAssistDock document={document} selection={["frame-a"]} canEdit onClose={() => {}} loadRenderer={() => Promise.reject(new Error("no engine"))} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("ai-dock-outbound").textContent).toMatch(/design tokens|tokeny/i);
    const details = screen.getByTestId("ai-request-preview") as HTMLDetailsElement;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    const tokens = await screen.findByTestId("ai-request-tokens");
    expect(tokens).toHaveTextContent("brand.accent · Kolor · #10B981");
    expect(tokens).toHaveTextContent("Settings enabled · Włącz/wyłącz · nie");
    expect(tokens).not.toHaveTextContent(/boolean|false|color ·/);
    fireEvent.change(screen.getByRole("textbox", { name: pl["ai.dock.brief"] }), { target: { value: "Tidy up" } });
    fireEvent.click(screen.getByRole("button", { name: /Zaproponuj|Propose|Uruchom|Run/ }));
    await waitFor(() => expect(provider.calls).toHaveLength(1));
    expect(provider.calls[0]!.prompt).toContain('{"id":"accent","name":"brand.accent","type":"color","value":{"r":16,"g":185,"b":129,"a":255}}');
    for (const leak of LEAKS) expect(provider.calls[0]!.prompt).not.toContain(leak);
  });

  it("sends nothing when only private layers are selected, and does not widen the context", async () => {
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "s", operations: [] }));
    for (const selection of [["frame-b"], ["deep"]]) {
      const result = await runAiProposal({ profile: TEST_PROFILE, brief: "x", document: doc(), selectionIds: selection, engine: new ProposalEngine() });
      expect(result.ok ? null : result.failure.kind).toBe("context_blocked");
    }
    expect(provider.calls).toHaveLength(0);
  });
});
