import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { ProviderError, ProviderErrorCode } from "@layouthero/provider";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { useAiDockSession } from "./aiDockSession.ts";
import { Design } from "../routes/Design.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas.ts";
import { buildEditorCommands } from "../editor/commands.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import { setAiTokenLimit } from "./aiBudget.ts";
import { recordAiProfileTest, saveAiProfile } from "./aiProfiles.ts";
import { TEST_PROFILE, greenFrameOperations, installFakeAi, resetFakeAi } from "./aiTest.fixture.ts";

function frame(id: string, name: string): Node {
  return {
    id: parseId(id),
    kind: "frame",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  } as Node;
}

function makeDoc(): Document {
  const iso = "2026-12-20T10:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-dock"),
      project_id: parseId("proj-dock"),
      title: "Dock",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [frame("frame-1", "Hero"), frame("frame-2", "Footer")],
          ordered_root_ids: [parseId("frame-1"), parseId("frame-2")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [
      {
        id: parseId("token-existing"),
        name: "brand.primary",
        kind: { kind: "color" },
        value: { r: 1, g: 2, b: 3, a: 255 },
        alias: null,
      },
    ],
    components: [],
  };
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  resetFakeAi();
});

/** Dock wired like Design wires it: one store, onCommand = one batch, undo = store undo. */
function Harness({
  store,
  selection = ["frame-1"],
  spy,
}: {
  store: DocumentStore;
  selection?: string[];
  spy?: (batch: CanvasBatch) => void;
}) {
  const [document, setDocument] = React.useState(store.getDocument());
  const [open, setOpen] = React.useState(true);
  const session = useAiDockSession("proj-dock");
  return (
    <MemoryRouter>
      <button type="button" onClick={() => setOpen(true)}>Asystent</button>
      <button
        type="button"
        onClick={() => {
          store.applyBatch({
            expected_revision: store.getRevision(),
            operations: [{ kind: "UpdateNode", id: parseId("frame-2"), patch: { name: "Manual edit" } }],
            actor: createOwnerActor("owner-1"),
          });
          setDocument(store.getDocument());
        }}
      >
        Ręczna edycja
      </button>
      {open ? <AiAssistDock
        document={document}
        selection={selection}
        canEdit
        session={session}
        onClose={() => { session.leave(); setOpen(false); }}
        onCommand={(batch) => {
          spy?.(batch);
          const result = applyCanvasCommand(store, batch);
          if (result.ok) setDocument(store.getDocument());
          return result;
        }}
        onUndo={() => {
          store.undo({ expected_revision: store.getRevision() });
          setDocument(store.getDocument());
        }}
      /> : null}
    </MemoryRouter>
  );
}

function newStore() {
  return new DocumentStore({ document: makeDoc(), defaultActor: createOwnerActor("owner-1") });
}

async function ask(text = "Zmień kolor na zielony") {
  fireEvent.change(screen.getByLabelText("Polecenie dla asystenta"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Uruchom asystenta" }));
}

describe("UX14 AI assist dock", () => {
  it("shows the honest no-provider state with a Connections link and keeps Run disabled", () => {
    render(<Harness store={newStore()} />);
    expect(screen.getByTestId("ai-dock-no-provider").textContent).toContain("Brak skonfigurowanego dostawcy AI");
    expect(screen.getByRole("link", { name: "Otwórz Połączenia" })).toHaveAttribute("href", "/settings/connections");
    fireEvent.change(screen.getByLabelText("Polecenie dla asystenta"), { target: { value: "x" } });
    expect(screen.getByRole("button", { name: "Uruchom asystenta" })).toBeDisabled();
  });

  it("shows context, provider and permission, then the diff; apply is ONE undoable batch", async () => {
    const provider = installFakeAi(() => ({
      proposal_id: "p1",
      summary: "Zielona ramka",
      operations: greenFrameOperations(makeDoc(), "frame-1"),
    }));
    const store = newStore();
    const spy = vi.fn();
    render(<Harness store={store} spy={spy} />);
    expect(screen.getByTestId("ai-dock-selection").textContent).toContain("Zaznaczone warstwy: Hero");
    expect(screen.getByTestId("ai-dock-selection")).toHaveAttribute("data-node-ids", "frame-1");
    expect(screen.getByTestId("ai-dock-provider").textContent).toContain("Fake local");
    expect(screen.getByTestId("ai-dock-provider").textContent).toContain("127.0.0.1");
    expect(screen.getByTestId("ai-dock-permission").textContent).toContain("tylko propozycja");

    await ask();
    const proposal = await screen.findByTestId("ai-dock-proposal");
    expect(provider.calls[0]!.prompt).toContain("Zmień kolor na zielony");
    expect(provider.calls[0]!.prompt).toContain('"selected_frames":["frame-1"]');
    expect(screen.getByTestId("ai-layer-diff").textContent).toContain("Zmieniono: Hero");
    expect(proposal.querySelectorAll(".lh-proposal-op")).toHaveLength(3);
    expect(store.getRevision()).toBe(1);
    expect(spy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Zastosuj zmianę" }));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0].operations).toHaveLength(3);
    expect(store.getRevision()).toBe(2);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toMatchObject({ kind: "solid", g: 185 });
    expect(screen.getByTestId("ai-dock-applied").textContent).toContain("jedną transakcją");

    fireEvent.click(screen.getByRole("button", { name: "Cofnij zastosowaną zmianę" }));
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toEqual({ kind: "none" });
    expect(store.getDocument().tokens).toHaveLength(1);
    expect(store.getDocument().manifest.pages[0]!.nodes).toHaveLength(2);
  });

  // Safari reports that Enter after the composition has ended: isComposing is false there and the key code is 229.
  it("Enter that only ends a composed character sends nothing", async () => {
    const provider = installFakeAi(() => ({ proposal_id: "p1", summary: "x", operations: [] }));
    render(<Harness store={newStore()} />);
    const field = screen.getByLabelText("Polecenie dla asystenta");
    fireEvent.change(field, { target: { value: "にほん" } });
    fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(provider.calls).toHaveLength(0);
    expect(field).toHaveValue("にほん");
  });

  it("the focus stays in the dock when Apply, Undo or Reject goes away with it", async () => {
    installFakeAi(() => ({ proposal_id: "p1", summary: "Zielona ramka", operations: greenFrameOperations(makeDoc(), "frame-1") }));
    render(<Harness store={newStore()} />);
    const press = async (name: string) => {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
      await waitFor(() => expect(button.isConnected && !(button as HTMLButtonElement).disabled).toBe(false));
      await waitFor(() => expect(screen.getByTestId("ai-dock").contains(document.activeElement)).toBe(true));
    };
    await ask();
    await screen.findByTestId("ai-dock-proposal");
    await press("Zastosuj zmianę");
    await press("Cofnij zastosowaną zmianę");
    // Nothing invites to an undo that would take back another change.
    expect(screen.queryByRole("button", { name: "Cofnij zastosowaną zmianę" })).toBeNull();
    expect(screen.getByTestId("ai-dock-applied").textContent).not.toContain("Ctrl+Z");
    expect(screen.getByTestId("ai-dock-applied").textContent).toContain("Zastosowana zmiana została cofnięta");
    await ask();
    await screen.findByTestId("ai-dock-proposal");
    await press("Odrzuć propozycję");
  });

  it("a met limit has its field once, in the message, also with the rules open", async () => {
    installFakeAi(() => ({ proposal_id: "p1", summary: "x", operations: [] }));
    setAiTokenLimit(10);
    render(<Harness store={newStore()} />);
    expect(screen.getAllByLabelText(/Limit tokenów/)).toHaveLength(1);
    await ask();
    await screen.findByTestId("ai-dock-budget");
    expect(screen.getAllByLabelText(/Limit tokenów/)).toHaveLength(1);
    setAiTokenLimit(null);
  });

  it("closed for a look at the inspector and opened again, it has the same command, answer and choices", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "Zielona ramka", operations: greenFrameOperations(makeDoc(), "frame-1") }));
    const store = newStore();
    render(<Harness store={store} />);
    const close = () => {
      fireEvent.click(screen.getByRole("button", { name: /Zamknij/ }));
      expect(screen.queryByTestId("ai-dock")).toBeNull();
    };
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Asystent" }));
    fireEvent.change(screen.getByLabelText("Polecenie dla asystenta"), { target: { value: "Zielona" } });
    close();
    open();
    expect(screen.getByLabelText("Polecenie dla asystenta")).toHaveValue("Zielona");

    await ask();
    fireEvent.click(within(await screen.findByTestId("ai-dock-proposal")).getByRole("checkbox", { name: /^Nowy token/ }));
    close();
    open();
    expect(screen.getByTestId("ai-dock-chosen").textContent).toContain("1 z 3");
    fireEvent.click(screen.getByRole("button", { name: "Zastosuj zmianę" }));
    expect(store.getRevision()).toBe(2);
    expect(store.getDocument().tokens).toHaveLength(1);

    // An answer to a document that changed in between says so, as it does in an open dock.
    await ask();
    await screen.findByTestId("ai-dock-proposal");
    close();
    fireEvent.click(screen.getByRole("button", { name: "Ręczna edycja" }));
    open();
    expect(screen.getByTestId("ai-dock-stale")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zastosuj zmianę" })).toBeDisabled();
  });

  it("Enter sends the command, Shift+Enter and an unfinished composed character do not", async () => {
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "", operations: greenFrameOperations(makeDoc(), "frame-1") }));
    render(<Harness store={newStore()} />);
    const field = screen.getByLabelText("Polecenie dla asystenta");
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.change(field, { target: { value: "Zielona ramka" } });
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    expect(provider.calls).toHaveLength(0);
    expect(screen.queryByTestId("ai-dock-running")).toBeNull();
    fireEvent.keyDown(field, { key: "Enter" });
    await screen.findByTestId("ai-dock-proposal");
    expect(provider.calls).toHaveLength(1);
  });

  it("P2-B-04: a part of the operations is applied in one step; what needs a left out one is left out too", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "", operations: greenFrameOperations(makeDoc(), "frame-1") }));
    const store = newStore();
    const spy = vi.fn();
    render(<Harness store={store} spy={spy} />);
    await ask();
    const proposal = await screen.findByTestId("ai-dock-proposal");
    const box = (name: RegExp) => within(proposal).getByRole("checkbox", { name });
    expect(within(proposal).getAllByRole("checkbox").map((entry) => (entry as HTMLInputElement).checked)).toEqual([true, true, true]);

    // The new layer uses the new token: without the token it can not be made.
    fireEvent.click(box(/^Nowy token/));
    expect(box(/^Nowa warstwa/)).not.toBeChecked();
    expect(box(/^Nowa warstwa/)).toBeDisabled();
    expect(box(/^Nowa warstwa/)).toHaveAccessibleDescription("Potrzebuje zmiany: 2.");
    expect(screen.getByTestId("ai-dock-chosen").textContent).toContain("1 z 3");
    expect(screen.getByTestId("ai-layer-diff").textContent).toBe("Zmieniono: Hero (wypełnienie)");
    // Taken back, its dependant comes back as well.
    fireEvent.click(box(/^Nowy token/));
    expect(box(/^Nowa warstwa/)).toBeChecked();

    // Nothing chosen, nothing to apply. Choosing alone never writes.
    fireEvent.click(box(/^Nowy token/));
    fireEvent.click(box(/^Zmiana stylu: Hero #/));
    expect(screen.getByRole("button", { name: "Zastosuj zmianę" })).toBeDisabled();
    fireEvent.click(box(/^Zmiana stylu: Hero #/));
    expect(spy).not.toHaveBeenCalled();
    expect(store.getRevision()).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Zastosuj zmianę" }));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0].operations).toHaveLength(1);
    expect(store.getDocument().tokens).toHaveLength(1);
    expect(store.getDocument().manifest.pages[0]!.nodes).toHaveLength(2);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toMatchObject({ kind: "solid", g: 185 });
    expect(screen.getByTestId("ai-dock-applied").textContent).toContain("1 z 3");
    fireEvent.click(screen.getByRole("button", { name: "Cofnij zastosowaną zmianę" }));
    expect(store.getDocument().manifest).toMatchObject({ pages: makeDoc().manifest.pages });
  });

  it("P2-B-04: the dock tells a chosen profile that is not connected and a saved one that is not chosen", () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "", operations: [] }));
    const view = render(<Harness store={newStore()} />);
    expect(screen.getByTestId("ai-dock-terms").textContent).toContain("niesprawdzony");
    const terms = screen.getByTestId("ai-dock-terms").closest("details")!;
    expect(terms.open, "nothing to warn about: one line").toBe(false);
    recordAiProfileTest(TEST_PROFILE.id, { at: "2026-12-22T10:00:00.000Z", ok: false, reason: "server_error", status: 500 });
    view.rerender(<Harness store={newStore()} />);
    expect(screen.getByTestId("ai-dock-connection").textContent).toContain("status 500");
    expect(terms.open, "a server that does not answer is said at once").toBe(true);
    view.unmount();

    window.localStorage.clear();
    saveAiProfile(TEST_PROFILE, { choose: false });
    render(<Harness store={newStore()} />);
    expect(screen.getByTestId("ai-dock-no-provider").textContent).toContain("Nie wybrano modelu");
    expect(screen.getByRole("link", { name: "Otwórz Połączenia" })).toHaveAttribute("href", "/settings/connections");
  });

  it("reject changes nothing", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "", operations: greenFrameOperations(makeDoc(), "frame-1") }));
    const store = newStore();
    const spy = vi.fn();
    render(<Harness store={store} spy={spy} />);
    await ask();
    await screen.findByTestId("ai-dock-proposal");
    fireEvent.click(screen.getByRole("button", { name: "Odrzuć propozycję" }));
    expect(screen.getByTestId("ai-dock-info").textContent).toContain("Dokument bez zmian");
    expect(spy).not.toHaveBeenCalled();
    expect(store.getRevision()).toBe(1);
  });

  it.each([
    ["unreachable", ProviderErrorCode.ENDPOINT_UNREACHABLE, /Nie można połączyć się z lokalnym modelem/],
    ["timeout", ProviderErrorCode.REQUEST_TIMEOUT, /nie odpowiedział w wyznaczonym czasie/],
  ])("shows the %s error and leaves the document untouched", async (kind, code, text) => {
    installFakeAi(() => {
      throw new ProviderError(code);
    });
    const store = newStore();
    render(<Harness store={store} />);
    await ask();
    const error = await screen.findByTestId("ai-dock-error");
    expect(error.getAttribute("data-failure")).toBe(kind);
    expect(error.textContent).toMatch(text);
    expect(error).toHaveAttribute("role", "alert");
    expect(store.getRevision()).toBe(1);
  });

  it("shows invalid output and a whole-batch rejection", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "bez operacji" }));
    const store = newStore();
    render(<Harness store={store} />);
    await ask();
    expect((await screen.findByTestId("ai-dock-error")).getAttribute("data-failure")).toBe("invalid_output");

    installFakeAi(() => ({
      proposal_id: "p",
      summary: "",
      operations: [...greenFrameOperations(makeDoc(), "frame-1"), { kind: "Nope" }],
    }));
    await ask("jeszcze raz");
    await waitFor(() =>
      expect(screen.getByTestId("ai-dock-error").getAttribute("data-failure")).toBe("rejected"),
    );
    expect(screen.getByTestId("ai-dock-error").textContent).toContain("odrzucona w całości");
    expect(screen.queryByTestId("ai-dock-proposal")).not.toBeInTheDocument();
    expect(store.getRevision()).toBe(1);
  });

  it("Cancel aborts the request; manual editing stays available while busy", async () => {
    let cancelled = false;
    const provider = installFakeAi(
      (_input, signal) =>
        new Promise((_resolve, reject) => {
          signal?.onCancel(() => {
            cancelled = true;
            reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED));
          });
        }),
    );
    const store = newStore();
    render(<Harness store={store} />);
    await ask();
    await screen.findByTestId("ai-dock-running");
    await waitFor(() => expect(provider.calls).toHaveLength(1));
    // Busy: the manual control still works and the document changes.
    const manual = screen.getByRole("button", { name: "Ręczna edycja" });
    expect(manual).toBeEnabled();
    fireEvent.click(manual);
    expect(store.getRevision()).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    const error = await screen.findByTestId("ai-dock-error");
    expect(error.getAttribute("data-failure")).toBe("cancelled");
    expect(error.textContent).toContain("Anulowano");
    expect(cancelled).toBe(true);
    expect(store.getRevision()).toBe(2);
  });

  it("stale proposal: manual edit after the proposal disables Apply and offers regeneration", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "", operations: greenFrameOperations(makeDoc(), "frame-1") }));
    const store = newStore();
    const spy = vi.fn();
    render(<Harness store={store} spy={spy} />);
    await ask();
    await screen.findByTestId("ai-dock-proposal");
    fireEvent.click(screen.getByRole("button", { name: "Ręczna edycja" }));
    const stale = await screen.findByTestId("ai-dock-stale");
    expect(stale.textContent).toContain("wersja 1 → 2");
    expect(screen.getByRole("button", { name: "Zastosuj zmianę" })).toBeDisabled();
    expect(spy).not.toHaveBeenCalled();

    // Regenerate on the current revision, then apply works.
    fireEvent.click(within(stale).getByRole("button", { name: "Wygeneruj ponownie" }));
    await waitFor(() => expect(screen.queryByTestId("ai-dock-stale")).not.toBeInTheDocument());
    fireEvent.click(await screen.findByRole("button", { name: "Zastosuj zmianę" }));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(store.getRevision()).toBe(3);
  });
});

describe("UX14 registry command and Design toolbar", () => {
  function fakeRenderer(): RustRenderer {
    const sceneFor = (_w: unknown, width = 100, height = 100): RendererScene => ({
      width,
      height,
      layoutContentHash: "dock",
      nodes: [],
      diagnostics: [],
      png: new Uint8Array(0),
      rgba: new Uint8Array(width * height * 4),
    });
    return {
      project: sceneFor,
      projectWire: sceneFor,
      projectShapes: sceneFor,
      projectShapesWire: sceneFor,
      hitTest: () => null,
      dispose: () => {},
    } as unknown as RustRenderer;
  }

  it("registers ai-assist without a default shortcut; unavailable when not editable", () => {
    const run = vi.fn();
    const ctx = { canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false, selectionCount: 0, canvasReady: true, tool: "select" as const };
    const noop = () => undefined;
    const actions = {
      setTool: noop, undo: noop, redo: noop, save: noop, openHistory: noop, openPalette: noop, deleteSelection: noop,
      zoomIn: noop, zoomOut: noop, fitPage: noop, fitSelection: noop, focusLayers: noop, focusInspector: noop,
      openAiAssist: run,
    };
    const command = buildEditorCommands(ctx, actions).find((entry) => entry.id === "ai-assist")!;
    expect(command.shortcut).toBeNull();
    expect(command.defaultShortcut).toBeNull();
    expect(command.available).toBe(true);
    command.run();
    expect(run).toHaveBeenCalledTimes(1);
    expect(buildEditorCommands({ ...ctx, canEdit: false }, actions).find((entry) => entry.id === "ai-assist")!.available).toBe(false);
    expect(buildEditorCommands(ctx, { ...actions, openAiAssist: undefined }).some((entry) => entry.id === "ai-assist")).toBe(false);
  });

  it("is closed by default, opened by the toolbar button and by the palette command", async () => {
    const store = new DocumentStore({ document: makeDoc(), defaultActor: createOwnerActor("owner-1") });
    const pageId = "page-1";
    function Wrapper() {
      const [document, setDocument] = React.useState(store.getDocument());
      return (
        <MemoryRouter>
          <Design
            document={document}
            pageId={pageId}
            loadRenderer={async () => fakeRenderer()}
            onPreview={(batch) => previewCanvasCommand(store, batch)}
            onCommand={(batch) => {
              const result = applyCanvasCommand(store, batch);
              if (result.ok) setDocument(store.getDocument());
              return result;
            }}
          />
        </MemoryRouter>
      );
    }
    render(<Wrapper />);
    expect(screen.queryByTestId("ai-dock")).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Asystent AI" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(await screen.findByTestId("ai-dock")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Asystent AI" })).toHaveAttribute("aria-pressed", "true");
    // Without a saved profile the dock is honest and manual tools stay enabled.
    expect(screen.getByTestId("ai-dock-no-provider")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Ramka/ })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Zamknij asystenta" }));
    expect(screen.queryByTestId("ai-dock")).not.toBeInTheDocument();

    // Registry command via the command palette.
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const search = await screen.findByRole("searchbox", { name: "Szukaj polecenia" });
    fireEvent.change(search, { target: { value: "asystent" } });
    fireEvent.click(await screen.findByRole("option", { name: /Asystent AI: otwórz lub zamknij/ }));
    expect(await screen.findByTestId("ai-dock")).toBeInTheDocument();
  });
});
