import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
  type Token,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { pl } from "../i18n/pl.ts";
import { Review } from "./Review";
import { greenFrameOperations, installFakeAi, resetFakeAi } from "../ai/aiTest.fixture.ts";

function makeNode(overrides: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">): Node {
  return {
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [10000, 10000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
    ...overrides,
  };
}

function makeDoc(options: { withPrivate?: boolean } = {}): Document {
  const iso = "2026-12-19T12:00:00.000Z";
  const frame = makeNode({
    id: parseId("frame-1"),
    kind: "frame",
    name: "Frame 1",
    geometry: { x: 0, y: 0, width: 300, height: 200, rotation: 0 },
    children: [parseId("text-public")],
  });
  const publicText = makeNode({
    id: parseId("text-public"),
    kind: "text",
    name: "Public heading",
    parent_id: parseId("frame-1"),
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    text: { characters: "Welcome to the public page", font_size: 20, font_id: "inter-regular-4.0" },
  });
  const nodes: Node[] = [frame, publicText];
  const roots = [parseId("frame-1")];
  if (options.withPrivate !== false) {
    const privateLayer = makeNode({
      id: parseId("layer-private"),
      kind: "frame",
      name: "Private draft layer",
      geometry: { x: 320, y: 0, width: 300, height: 200, rotation: 0 },
      semantic_role: "private",
      children: [parseId("text-private")],
    });
    const privateText = makeNode({
      id: parseId("text-private"),
      kind: "text",
      name: "Private pricing draft",
      parent_id: parseId("layer-private"),
      geometry: { x: 320, y: 0, width: 200, height: 40, rotation: 0 },
      text: { characters: "Client confidential pricing draft", font_size: 16, font_id: "inter-regular-4.0" },
    });
    nodes.push(privateLayer, privateText);
    roots.push(parseId("layer-private"));
  }
  const token: Token = {
    id: parseId("token-existing"),
    name: "brand.primary",
    kind: { kind: "color" },
    value: { r: 88, g: 73, b: 213, a: 255 },
    alias: null,
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-review-props"),
      project_id: parseId("proj-review-props"),
      title: "Proposal document",
      created_at: iso,
      updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: roots }],
      active_branch: null,
      revision: 1,
    },
    tokens: [token],
    components: [],
  };
}

function makeProject(document: Document): LocalProject {
  const commands = new DocumentStore({
    document: structuredClone(document),
    defaultActor: createOwnerActor("owner-1"),
  });
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
  } as unknown as LocalProject["session"];
  return {
    opened: { projectId: "proj-review-props" } as LocalProject["opened"],
    commands,
    session,
  };
}

function renderReview(project: LocalProject) {
  return render(
    <MemoryRouter>
      <LocalProjectContext.Provider value={project}>
        <Review />
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
}

// D02: proposals come from a fake provider through the real pipeline. It returns the same
// three dependent operations (SetStyle, CreateToken, CreateNode bound to it) these tests used
// to get from the hardcoded mock, so the per-operation and stale-document assertions stay as they were.
beforeEach(() => {
  installFakeAi(() => ({
    proposal_id: "fake-1",
    summary: "Zielona ramka",
    operations: greenFrameOperations(makeDoc(), "frame-1"),
  }));
});
afterEach(() => resetFakeAi());

describe("Review AI proposals: per-operation accept/reject and dependencies (M3-05 / AI06 / AI07)", () => {
  it("keeps a refused single-operation draft out of the pending list", async () => {
    const project = makeProject(makeDoc());
    project.commands.setPermissionHook(({ action }) => action === "preview" ? { ok: true } : { ok: false, reason: "Write refused" });
    renderReview(project);
    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    await screen.findByTestId("ai-proposal");
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź operację 1" }));
    expect(screen.getByTestId("ai-status")).toHaveTextContent("Nie przyjęto operacji 1");
    expect(screen.getAllByTestId("pending-proposal")).toHaveLength(1);
    expect(screen.getByTestId("pending-proposal")).toHaveAccessibleName(/^Propozycja 1 ·/);
    expect(project.commands.getRevision()).toBe(1);
  });

  it("lists pending proposals, blocks dependent operations, accepts one operation as one command and undoes it", async () => {
    const project = makeProject(makeDoc());
    renderReview(project);

    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    const proposal = await screen.findByTestId("ai-proposal");
    expect(proposal.getAttribute("data-proposal-status")).toBe("draft");
    expect(screen.getAllByTestId("pending-proposal")).toHaveLength(1);
    expect(screen.getByTestId("pending-proposal").textContent).toContain("3");
    const ops = within(proposal).getAllByTestId(/^proposal-op-/);
    expect(ops).toHaveLength(3);
    expect(within(proposal).getByTestId("proposal-op-0").textContent).toMatch(/Zmiana stylu: \S.*#/);
    expect(within(proposal).getByTestId("proposal-op-1").textContent).toMatch(/Nowy token: \S/);
    expect(within(proposal).getByTestId("proposal-op-2").textContent).toMatch(/Nowa warstwa: \S/);
    expect(within(proposal).getByTestId("proposal-op-2").textContent).toContain("Zależy od: operacja 2");

    // Reject the prerequisite token operation: the dependent binding is blocked.
    fireEvent.click(screen.getByRole("button", { name: "Odrzuć operację 2" }));
    await waitFor(() =>
      expect(screen.getByTestId("ai-status").textContent).toContain("Odrzucono operację 2"),
    );
    expect(screen.getByTestId("op-status-1")).toHaveAttribute("data-status", "rejected");
    expect(screen.getByTestId("op-blocked-2").textContent).toContain(
      "operacja 2 została odrzucona",
    );
    const blockedAccept = screen.getByRole("button", { name: "Zatwierdź operację 3" });
    expect(blockedAccept).toBeDisabled();
    expect(blockedAccept).toHaveAccessibleDescription(/odrzucona/);
    expect(project.commands.getRevision()).toBe(1);

    // Accept the independent style operation: one undoable command.
    const docBefore = project.commands.getDocument();
    expect(docBefore.manifest.pages[0]!.nodes.find((n) => n.id.value === "frame-1")!.paint).toEqual({
      kind: "none",
    });
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź operację 1" }));
    await waitFor(() => expect(project.commands.getRevision()).toBe(2));
    expect(screen.getByTestId("op-status-0")).toHaveAttribute("data-status", "accepted");
    expect(screen.getByTestId("ai-status").textContent).toContain("jako jedną komendę");
    const appliedDoc = project.commands.getDocument();
    expect(appliedDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "frame-1")!.paint).toEqual({
      kind: "solid",
      r: 16,
      g: 185,
      b: 129,
      a: 255,
    });
    expect(appliedDoc.tokens.map((token) => token.id.value)).toEqual(["token-existing"]);
    expect(screen.getByRole("button", { name: "Zatwierdź" })).toBeDisabled();

    // Undo the accepted operation as one command.
    fireEvent.click(screen.getByRole("button", { name: "Cofnij operację 1" }));
    await waitFor(() => expect(project.commands.getRevision()).toBe(3));
    expect(project.commands.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "frame-1")!.paint).toEqual({
      kind: "none",
    });
    expect(screen.getByTestId("op-status-0")).toHaveAttribute("data-status", "pending");
    expect(screen.getByTestId("ai-status").textContent).toContain("Cofnięto operację 1");
  });

  it("denies applying a stale proposal after an external edit and leaves the document unchanged", async () => {
    const project = makeProject(makeDoc());
    renderReview(project);

    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    await screen.findByTestId("ai-proposal");

    const external = project.commands.applyBatch({
      expected_revision: project.commands.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { name: "Edited elsewhere" } }],
      actor: createOwnerActor("owner-1"),
    });
    expect(external.ok).toBe(true);
    expect(project.commands.getRevision()).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź" }));
    await waitFor(() => expect(screen.getByTestId("ai-status").textContent).toContain("Nie zatwierdzono"));
    expect(screen.getByTestId("ai-status").textContent).toContain("revision 1");
    expect(project.commands.getRevision()).toBe(2);
    expect(project.commands.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "frame-1")!.paint).toEqual({
      kind: "none",
    });

    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź operację 1" }));
    await waitFor(() => expect(screen.getByTestId("ai-status").textContent).toContain("konflikt wersji"));
    expect(project.commands.getRevision()).toBe(2);
  });

  it("a proposal decided to its end is no old one: it leaves the list and says how much of it was applied", async () => {
    const project = makeProject(makeDoc());
    renderReview(project);
    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    await screen.findByTestId("ai-proposal");

    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź operację 1" }));
    await waitFor(() => expect(project.commands.getRevision()).toBe(2));
    // Its own step is not a change of the document behind its back.
    expect(screen.queryByTestId("ai-stale")).toBeNull();
    expect(screen.getByTestId("ai-proposal").textContent).toContain("zastosowana częściowo");
    expect(screen.getAllByTestId("pending-proposal")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Odrzuć operację 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Odrzuć operację 3" }));
    await waitFor(() => expect(screen.queryAllByTestId("pending-proposal")).toHaveLength(0));
    act(() => {
      project.commands.applyBatch({ expected_revision: 2, operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { name: "Later" } }], actor: createOwnerActor("owner-1") });
    });
    expect(screen.queryByTestId("ai-stale")).toBeNull();
  });

  it("tells what is left of a proposal once the document changed between two decisions", async () => {
    const project = makeProject(makeDoc());
    renderReview(project);
    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    await screen.findByTestId("ai-proposal");
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź operację 1" }));
    await waitFor(() => expect(project.commands.getRevision()).toBe(2));
    act(() => {
      project.commands.applyBatch({ expected_revision: 2, operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { name: "Later" } }], actor: createOwnerActor("owner-1") });
    });
    const stale = await screen.findByTestId("ai-stale");
    expect(stale.textContent).toContain("wersja 2 → 3");
    expect(stale.textContent).toContain("Reszty propozycji nie zastosowano");
    expect(stale.textContent).not.toContain("Niczego nie zastosowano");
  });

  it("“generate again” asks the question of the proposal, and keeps the old one when no new one comes", async () => {
    const prompts: string[] = [];
    let fails = true;
    installFakeAi((input) => {
      prompts.push(input.prompt);
      if (prompts.length > 1 && fails) throw new Error("no answer");
      return { proposal_id: "p", summary: "s", operations: greenFrameOperations(makeDoc(), "frame-1") };
    });
    const project = makeProject(makeDoc());
    renderReview(project);
    const brief = screen.getByLabelText(pl["review.ai.brief"]);
    fireEvent.change(brief, { target: { value: "Zielone tło" } });
    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    await screen.findByTestId("ai-proposal");
    fireEvent.change(brief, { target: { value: "" } });
    act(() => {
      project.commands.applyBatch({ expected_revision: 1, operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { name: "Later" } }], actor: createOwnerActor("owner-1") });
    });
    const again = () => fireEvent.click(within(screen.getByTestId("ai-stale")).getByRole("button", { name: pl["ai.staleRegenerate"] }));
    await screen.findByTestId("ai-stale");
    again();
    await waitFor(() => expect(prompts).toHaveLength(2));
    expect(prompts[1]).toContain("Zielone tło");
    await waitFor(() => expect(screen.getByTestId("ai-status").getAttribute("role")).toBe("alert"));
    expect(screen.getByTestId("ai-proposal")).toHaveAttribute("data-proposal-status", "draft");
    fails = false;
    again();
    await waitFor(() => expect(screen.queryByTestId("ai-stale")).toBeNull());
    expect(screen.getAllByTestId("pending-proposal")).toHaveLength(1);
  });

  it("reports a proposal error when the selected frame is missing and creates no proposal", async () => {
    const project = makeProject(makeDoc());
    renderReview(project);

    const removed = project.commands.applyBatch({
      expected_revision: project.commands.getRevision(),
      operations: [{ kind: "DeleteNode", id: parseId("frame-1") }],
      actor: createOwnerActor("owner-1"),
    });
    expect(removed.ok).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    await waitFor(() =>
      expect(screen.getByTestId("ai-status").textContent).toContain("nie ma już w dokumencie. Nic nie wysłano."),
    );
    expect(screen.getByTestId("ai-status").getAttribute("role")).toBe("alert");
    expect(screen.queryByTestId("ai-proposal")).not.toBeInTheDocument();
    expect(screen.queryAllByTestId("pending-proposal")).toHaveLength(0);
    expect(project.commands.getRevision()).toBe(2);
  });
});

describe("Review context preview and consent (AI02 / AI08)", () => {
  it("shows actual preview items with provenance, excludes the private layer by default, binds consent to the hash, invalidates it on change and handles revocation", async () => {
    const project = makeProject(makeDoc({ withPrivate: true }));
    renderReview(project);

    expect(screen.getByTestId("context-loading")).toBeInTheDocument();
    await screen.findByTestId("context-summary");
    const summary = screen.getByTestId("context-summary").textContent ?? "";
    expect(summary).toMatch(/^Wersja \d+ · elementów: \d+ · około \d+ tokenów$/);
    // P2-B-05: the whole list with fields, sources and the hash is one click away, not on top.
    const all = screen.getByTestId("context-all-fields");
    expect(all).not.toHaveAttribute("open");
    const readable = screen.getByTestId("context-readable-fields");
    expect(readable).toHaveTextContent(/nazwa/i);
    expect(readable).not.toHaveTextContent(/field name|provenance/);
    const exact = screen.getByTestId("context-record");
    expect(exact).not.toHaveAttribute("open");
    expect(exact.querySelector("summary")).toHaveTextContent("Szczegóły techniczne");
    expect(all.textContent).toMatch(/[0-9a-f]{64}/);

    const items = screen.getByTestId("context-items").textContent ?? "";
    expect(items).toContain("Welcome to the public page");
    expect(items).not.toContain("Client confidential pricing draft");
    expect(all.textContent).toContain("provenance: document · authority: data");
    expect(all.textContent).not.toContain("Client confidential pricing draft");
    expect(items).not.toContain("provenance");
    expect(screen.getByTestId("context-provenance").textContent).toContain("zakres bez zmian: tak");
    const privateCheckbox = screen.getByLabelText(/Private draft layer/) as HTMLInputElement;
    expect(privateCheckbox.checked).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Zezwól na kontekst" }));
    await waitFor(() =>
      expect(screen.getByTestId("context-consent").textContent).toContain("Zgoda ważna"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Przygotuj żądanie" }));
    await waitFor(() =>
      expect(screen.getByTestId("context-request").textContent).toContain("Przygotowano żądanie lokalne"),
    );
    expect(screen.getByTestId("context-request").textContent).not.toContain("confidential");

    // Enable the private layer: the preview changes and the old consent becomes invalid.
    fireEvent.click(privateCheckbox);
    await waitFor(() =>
      expect(screen.getByTestId("context-items").textContent).toContain(
        "Client confidential pricing draft",
      ),
    );
    expect(screen.getByTestId("context-consent").textContent).toContain("Zgoda nieaktualna");
    fireEvent.click(screen.getByRole("button", { name: "Przygotuj żądanie" }));
    await waitFor(() =>
      expect(screen.getByTestId("context-request").textContent).toContain("CONTEXT_HASH_MISMATCH"),
    );
    expect(screen.getByTestId("context-request").getAttribute("role")).toBe("alert");

    // Revoke consent: further requests are denied and pending operations are reported cancelled.
    fireEvent.click(screen.getByRole("button", { name: "Odwołaj zgodę" }));
    await waitFor(() =>
      expect(screen.getByTestId("context-consent").textContent).toContain("Zgoda odwołana"),
    );
    expect(screen.getByTestId("context-notice").textContent).toContain("Anulowane operacje w kolejce: 0");
    fireEvent.click(screen.getByRole("button", { name: "Przygotuj żądanie" }));
    await waitFor(() =>
      expect(screen.getByTestId("context-request").textContent).toContain("CONSENT_REVOKED"),
    );
  });

  it("shows an empty-preview error when the document has no root layers", async () => {
    const doc = makeDoc({ withPrivate: false });
    doc.manifest.pages[0]!.nodes = [];
    doc.manifest.pages[0]!.ordered_root_ids = [];
    const project = makeProject(doc);
    renderReview(project);
    await waitFor(() =>
      expect(screen.getByTestId("context-error").textContent).toContain(
        "Dokument nie ma warstw do podglądu kontekstu",
      ),
    );
    expect(screen.getByRole("button", { name: "Zezwól na kontekst" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Przygotuj żądanie" })).toBeDisabled();
  });
});
