// The assistant's request, answer and words stay true while the person goes on working: one request at a time, a
// question that keeps its layers, an answer that is applied as it was shown, and no sentence that outlives its version.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import type { ProviderProposeOutput } from "@layouthero/provider";
import { withFittedGroups } from "../canvas/groupFit.ts";
import { AiAssistDock, type AiAssistDockProps } from "./AiAssistDock.tsx";
import { pl } from "../i18n/pl.ts";
import { closeAiDockSession, openAiDockSession, useAiDockSession, type AiDockSession, type FitOperations } from "./aiDockSession.ts";
import { readAiMemory } from "./aiMemory.ts";
import { installFakeAi, resetFakeAi } from "./aiTest.fixture.ts";

const node = (id: string, name: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const makeDoc = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "2026-12-30T00:00:00.000Z", updated_at: "2026-12-30T00:00:00.000Z", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: ["hero", "footer", "group"].map(parseId),
      nodes: [
        node("hero", "Hero"),
        node("footer", "Footer"),
        node("group", "Card", { kind: "group", children: [parseId("dot")] }),
        node("dot", "Dot", { kind: "rect", parent_id: parseId("group") }),
      ],
    }],
  },
  tokens: [],
  components: [],
});
const rename = (id: string, name: string): Operation => ({ kind: "UpdateNode", id: parseId(id), patch: { name } });
const resize = (id: string, width: number, height: number): Operation => ({ kind: "UpdateNode", id: parseId(id), patch: { geometry: { x: 0, y: 0, width, height, rotation: 0 } } });
const answer = (operations: Operation[]): ProviderProposeOutput => ({ proposal_id: "p", summary: "", operations }) as ProviderProposeOutput;

let session: AiDockSession;
let edit: (operations: Operation[]) => void;
/** The dock as Design holds it; `page` is the open page, which mounts the dock again. */
function Editor({ store, selection = ["hero"], page = "a", project, ...props }: { store: DocumentStore; selection?: string[]; page?: string; project?: AiDockSession } & Partial<AiAssistDockProps>) {
  const [document, setDocument] = React.useState(store.getDocument());
  session = useAiDockSession("proj", project);
  const write = (operations: readonly Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [...operations], actor: createOwnerActor("owner-1") });
    setDocument(store.getDocument());
    return result;
  };
  edit = (operations) => act(() => void write(operations));
  return (
    <MemoryRouter>
      <AiAssistDock
        key={page}
        document={document}
        selection={selection}
        canEdit
        session={session}
        onClose={session.leave}
        onCommand={(batch) => write(batch.operations)}
        onUndo={() => {
          store.undo({ expected_revision: store.getRevision() });
          setDocument(store.getDocument());
        }}
        loadRenderer={async () => { throw new Error("none"); }}
        {...props}
      />
    </MemoryRouter>
  );
}
const newStore = () => new DocumentStore({ document: makeDoc(), defaultActor: createOwnerActor("owner-1") });
const field = () => screen.getByLabelText("Polecenie dla asystenta");
const send = () => screen.getByRole("button", { name: "Uruchom asystenta" });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const ask = (text = "Krócej") => {
  type(text);
  fireEvent.click(send());
};

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  resetFakeAi();
});

describe("one request at a time", () => {
  it("Enter and a click in the same moment send one request", async () => {
    const provider = installFakeAi(() => answer([rename("hero", "New")]));
    render(<Editor store={newStore()} />);
    type("Krócej");
    const button = send();
    // Both reach the dock before it is drawn again.
    act(() => {
      field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      button.click();
    });
    await screen.findByTestId("ai-dock-proposal");
    expect(provider.calls).toHaveLength(1);
    expect(readAiMemory().runs).toHaveLength(1);
  });

  it("Cancel ends a request that is still being prepared, also when what it waits for never comes", async () => {
    const provider = installFakeAi(() => answer([rename("hero", "New")]));
    render(<Editor store={newStore()} loadBrief={() => new Promise(() => {})} />);
    ask();
    await screen.findByTestId("ai-dock-running");
    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect((await screen.findByTestId("ai-dock-error")).dataset.failure).toBe("cancelled");
    expect(provider.calls).toHaveLength(0);
  });

  it("an error nobody expected ends the request too, and the next one can be sent", async () => {
    const provider = installFakeAi(() => answer([rename("hero", "New")]));
    render(<Editor store={newStore()} />);
    const broken = vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(() => { throw new Error("not here"); });
    ask();
    expect((await screen.findByTestId("ai-dock-error")).dataset.failure).toBe("provider_error");
    broken.mockRestore();
    fireEvent.click(send());
    await screen.findByTestId("ai-dock-proposal");
    expect(provider.calls).toHaveLength(1);
  });

  it("what an ended request still delivers changes nothing", async () => {
    let deliver = (_output: ProviderProposeOutput) => {};
    installFakeAi(() => new Promise((resolve) => void (deliver = resolve)));
    render(<Editor store={newStore()} />);
    ask();
    await waitFor(() => expect(readAiMemory().runs[0]?.journal.stage).toBe("requested"));
    act(() => session.leave());
    await act(async () => deliver(answer([rename("hero", "Late")])));
    expect(screen.queryByTestId("ai-dock-proposal")).toBeNull();
    expect(screen.queryByTestId("ai-dock-running")).toBeNull();
  });
});

describe("another page", () => {
  it("the request goes on, and the command, the answer and the choices stay", async () => {
    let deliver = (_output: ProviderProposeOutput) => {};
    installFakeAi(() => new Promise((resolve) => void (deliver = resolve)));
    const store = newStore();
    const view = render(<Editor store={store} />);
    ask("Zmień nazwy");
    await waitFor(() => expect(readAiMemory().runs[0]?.journal.stage).toBe("requested"));
    view.rerender(<Editor store={store} page="b" selection={[]} />);
    expect(screen.getByTestId("ai-dock-running")).toBeInTheDocument();
    await act(async () => deliver(answer([rename("hero", "A"), rename("footer", "B")])));
    fireEvent.click(within(await screen.findByTestId("ai-dock-proposal")).getAllByRole("checkbox")[1]!);
    view.rerender(<Editor store={store} page="c" selection={[]} />);
    expect(field()).toHaveValue("Zmień nazwy");
    expect(screen.getByTestId("ai-dock-chosen").textContent).toContain("1 z 2");
  });
});

describe("another stage of the project", () => {
  it("the request goes on without Design, and its answer and the choices are there on the way back", async () => {
    let deliver = (_output: ProviderProposeOutput) => {};
    const provider = installFakeAi(() => new Promise((resolve) => void (deliver = resolve)));
    const store = newStore();
    const project = openAiDockSession("stage");
    project.show(true);
    const first = render(<Editor store={store} project={project} />);
    ask("Zmień nazwy");
    await waitFor(() => expect(readAiMemory().runs[0]?.journal.stage).toBe("requested"));
    first.unmount();
    expect(project.snapshot().phase.kind).toBe("running");
    const second = render(<Editor store={store} project={project} />);
    expect(screen.getByTestId("ai-dock-running")).toBeInTheDocument();
    second.unmount();
    await act(async () => deliver(answer([rename("hero", "A"), rename("footer", "B")])));
    await waitFor(() => expect(project.snapshot().phase.kind).toBe("proposal"));
    const third = render(<Editor store={store} project={project} />);
    fireEvent.click(within(await screen.findByTestId("ai-dock-proposal")).getAllByRole("checkbox")[1]!);
    third.unmount();
    render(<Editor store={store} project={project} />);
    expect(field()).toHaveValue("Zmień nazwy");
    expect(screen.getByTestId("ai-dock-chosen").textContent).toContain("1 z 2");
    expect(project.snapshot().open).toBe(true);
    expect(provider.calls).toHaveLength(1);
  });

  it("a project that is left ends its request, and says so with the command when it is opened again", async () => {
    let deliver = (_output: ProviderProposeOutput) => {};
    const provider = installFakeAi(() => new Promise((resolve) => void (deliver = resolve)));
    const store = newStore();
    const project = openAiDockSession("left");
    project.show(true);
    const view = render(<Editor store={store} project={project} />);
    ask("Zmień nazwy");
    await waitFor(() => expect(readAiMemory().runs[0]?.journal.stage).toBe("requested"));
    view.unmount();
    closeAiDockSession("left", project);
    await act(async () => deliver(answer([rename("hero", "Late")])));
    const again = openAiDockSession("left");
    expect(again.snapshot().open).toBe(true);
    render(<Editor store={store} project={again} />);
    expect(field()).toHaveValue("Zmień nazwy");
    expect(screen.getByTestId("ai-dock-error").textContent).toContain("Zapytanie zakończyło się");
    expect(screen.queryByTestId("ai-dock-run-id")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: pl["ai.retry"] }));
    await waitFor(() => expect(provider.calls).toHaveLength(2));
    await act(async () => deliver(answer([rename("hero", "New")])));
    await screen.findByTestId("ai-dock-proposal");
    expect(openAiDockSession("other").snapshot()).toMatchObject({ open: false, brief: "", phase: { kind: "idle" } });
  });

  it("an answer that waits when the project closes is offered as a saved one, not compared with another opening", async () => {
    installFakeAi(() => answer([rename("hero", "New")]));
    const store = newStore();
    const project = openAiDockSession("saved");
    const view = render(<Editor store={store} project={project} />);
    ask();
    await screen.findByTestId("ai-dock-proposal");
    view.unmount();
    closeAiDockSession("saved", project);
    render(<Editor store={store} project={openAiDockSession("saved")} />);
    expect(screen.queryByTestId("ai-dock-proposal")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: pl["ai.unfinished.open"] }));
    await screen.findByTestId("ai-dock-proposal");
  });
});

describe("what a question was about", () => {
  it("a retry after its layer was deleted sends nothing, least of all the rest of the document", async () => {
    const provider = installFakeAi(() => { throw new Error("no"); });
    render(<Editor store={newStore()} />);
    ask();
    await screen.findByTestId("ai-dock-error");
    expect(provider.calls).toHaveLength(1);
    edit([{ kind: "DeleteNode", id: parseId("hero") }]);
    fireEvent.click(screen.getByRole("button", { name: "Ponów to samo polecenie" }));
    await waitFor(() => expect(screen.getByTestId("ai-dock-error").dataset.failure).toBe("selection_gone"));
    expect(screen.getByTestId("ai-dock-error").textContent).toContain("nie ma już w dokumencie");
    expect(provider.calls).toHaveLength(1);
    // The same question again would end the same way.
    expect(screen.queryByRole("button", { name: "Ponów to samo polecenie" })).toBeNull();
  });

  it("stands with the answer once another layer is selected or another command is written", async () => {
    installFakeAi(() => answer([rename("hero", "New")]));
    const store = newStore();
    const view = render(<Editor store={store} />);
    ask("Zmień nazwę");
    await screen.findByTestId("ai-dock-proposal");
    expect(screen.queryByTestId("ai-dock-asked")).toBeNull();
    view.rerender(<Editor store={store} selection={["footer"]} />);
    expect(screen.getByTestId("ai-dock-asked").textContent).toBe("Pytanie: „Zmień nazwę”. Zaznaczone warstwy: Hero");
    expect(screen.getByTestId("ai-dock-selection").textContent).toBe("Zaznaczone warstwy: Footer");
  });

  it("is what “generate again” asks, also with an empty field", async () => {
    const provider = installFakeAi(() => answer([rename("hero", "New")]));
    render(<Editor store={newStore()} />);
    ask("Zmień nazwę");
    await screen.findByTestId("ai-dock-proposal");
    type("");
    edit([rename("footer", "Mine")]);
    fireEvent.click(within(screen.getByTestId("ai-dock-stale")).getByRole("button", { name: "Wygeneruj ponownie" }));
    await waitFor(() => expect(provider.calls).toHaveLength(2));
    expect(provider.calls[1]!.prompt).toContain("Zmień nazwę");
  });
});

describe("what is applied is what was shown", () => {
  it("a group that takes its content with it is shown and written the same", async () => {
    installFakeAi(() => answer([resize("group", 400, 200), rename("dot", "Point")]));
    const fit: FitOperations = (document, operations) => withFittedGroups(document, { expected_revision: document.manifest.revision, operations: [...operations] }, null).operations;
    const store = newStore();
    const onCommand = vi.fn((batch: { operations: Operation[] }) => store.applyBatch({ expected_revision: 1, operations: batch.operations, actor: createOwnerActor("owner-1") }));
    render(<Editor store={store} selection={["group"]} fit={fit} onCommand={onCommand} />);
    ask();
    const proposal = await screen.findByTestId("ai-dock-proposal");
    fireEvent.click(within(proposal).getAllByRole("checkbox")[1]!);
    // Without its own change the layer grows with the group: the list of changed layers names it before Apply.
    expect(screen.getByTestId("ai-dock").textContent).toMatch(/Dot/);
    fireEvent.click(screen.getByRole("button", { name: "Zastosuj zmianę" }));
    const dot = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "dot")!;
    expect(dot.name).toBe("Dot");
    expect(dot.geometry).toMatchObject({ width: 400, height: 200 });
    expect(screen.getByTestId("ai-dock-applied").textContent).toContain("Zastosowano 1 z 2");
  });
});

describe("after the design has changed", () => {
  it("compares only what is ticked: an unticked change of a layer that is gone is no obstacle", async () => {
    installFakeAi(() => answer([rename("hero", "A"), rename("footer", "B")]));
    render(<Editor store={newStore()} />);
    ask();
    fireEvent.click(within(await screen.findByTestId("ai-dock-proposal")).getAllByRole("checkbox")[1]!);
    edit([{ kind: "DeleteNode", id: parseId("footer") }]);
    expect(screen.queryAllByTestId("ai-stale-overlap")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Porównaj z bieżącym dokumentem" }));
    expect(screen.getByTestId("ai-compare-note").textContent).toContain("nowa propozycja");
    expect(screen.queryByTestId("ai-dock-stale")).toBeNull();
    expect(screen.getByRole("button", { name: "Zastosuj zmianę" })).toBeEnabled();
    // The next edit makes it old again, and the note goes with its version.
    edit([rename("dot", "Mine")]);
    expect(screen.getByTestId("ai-dock-stale")).toBeInTheDocument();
    expect(screen.queryByTestId("ai-compare-note")).toBeNull();
  });

  it("tells its own undo from another edit", async () => {
    installFakeAi(() => answer([rename("hero", "A")]));
    render(<Editor store={newStore()} />);
    ask();
    fireEvent.click(await screen.findByRole("button", { name: "Zastosuj zmianę" }));
    fireEvent.click(screen.getByRole("button", { name: "Cofnij zastosowaną zmianę" }));
    await waitFor(() => expect(screen.getByTestId("ai-dock-applied").textContent).toContain("Zastosowana zmiana została cofnięta."));
    ask();
    fireEvent.click(await screen.findByRole("button", { name: "Zastosuj zmianę" }));
    edit([rename("footer", "Mine")]);
    expect(screen.getByTestId("ai-dock-applied").textContent).toContain("Od tego czasu projekt się zmienił");
  });

  it("a saved answer that is opened later says that the design is another one now", async () => {
    installFakeAi(() => answer([rename("hero", "A")]));
    const store = newStore();
    const first = render(<Editor store={store} />);
    ask();
    await screen.findByTestId("ai-dock-proposal");
    first.unmount();
    store.applyBatch({ expected_revision: 1, operations: [rename("footer", "Mine")], actor: createOwnerActor("owner-1") });
    render(<Editor store={store} />);
    fireEvent.click(within(await screen.findByTestId("ai-unfinished-run")).getByRole("button", { name: "Otwórz zapisaną odpowiedź" }));
    await screen.findByTestId("ai-dock-proposal");
    expect(screen.getByTestId("ai-compare-note").textContent).toContain("Projekt zmienił się od czasu tej odpowiedzi");
  });

  it("a layer locked since the answer is named as the reason, before and after comparing again", async () => {
    installFakeAi(() => answer([rename("hero", "A")]));
    render(<Editor store={newStore()} />);
    ask();
    await screen.findByTestId("ai-dock-proposal");
    edit([{ kind: "UpdateNode", id: parseId("hero"), patch: { locked: true } }]);
    expect(screen.getByTestId("ai-stale-conflict").textContent).toContain(pl["ai.stale.locked"]);
    fireEvent.click(screen.getByRole("button", { name: "Porównaj z bieżącym dokumentem" }));
    expect(screen.getByTestId("ai-compare-note").textContent).toContain(pl["ai.stale.locked"]);
  });
});

describe("an answer that would change nothing", () => {
  it("is told as one, and not offered to be applied", async () => {
    installFakeAi(() => answer([rename("hero", "Hero")]));
    render(<Editor store={newStore()} />);
    ask();
    await waitFor(() => expect(screen.getByTestId("ai-dock").textContent).toContain(pl["ai.fail.empty"]));
    expect(screen.queryByTestId("ai-dock-proposal")).toBeNull();
  });
});

describe("a press on something that moves away before it is let go", () => {
  it("still does its work, unless the hand went elsewhere", async () => {
    installFakeAi(() => answer([rename("hero", "A"), rename("footer", "B")]));
    render(<Editor store={newStore()} />);
    ask();
    const result = await screen.findByTestId("ai-dock-proposal");
    const tick = () => within(result).getAllByRole("checkbox")[1]! as HTMLInputElement;
    // The browser gives the click to what holds both places.
    fireEvent.mouseDown(tick(), { clientX: 20, clientY: 300 });
    fireEvent.click(result, { clientX: 21, clientY: 300 });
    expect(tick().checked).toBe(false);
    // An ordinary click counts once.
    fireEvent.mouseDown(tick(), { clientX: 20, clientY: 300 });
    fireEvent.click(tick(), { clientX: 20, clientY: 300 });
    expect(tick().checked).toBe(true);
    fireEvent.mouseDown(tick(), { clientX: 20, clientY: 300 });
    fireEvent.click(result, { clientX: 20, clientY: 360 });
    expect(tick().checked).toBe(true);
    fireEvent.mouseDown(screen.getByRole("button", { name: pl["ai.dock.apply"] }), { clientX: 200, clientY: 500 });
    fireEvent.click(screen.getByTestId("ai-dock"), { clientX: 200, clientY: 500 });
    expect(await screen.findByTestId("ai-dock-applied")).toBeInTheDocument();
  });
});

describe("Escape in the panel", () => {
  const press = (init: KeyboardEventInit = {}) => fireEvent.keyDown(field(), { key: "Escape", ...init });

  it("closes it, but not one that ends a composed character", () => {
    const onClose = vi.fn();
    render(<Editor store={newStore()} onClose={onClose} />);
    press({ isComposing: true });
    press({ keyCode: 229 });
    expect(onClose).not.toHaveBeenCalled();
    press();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does nothing while a request runs: the way to stop it stays on the screen", async () => {
    installFakeAi(() => new Promise(() => {}));
    const onClose = vi.fn();
    render(<Editor store={newStore()} onClose={onClose} />);
    ask();
    await screen.findByRole("button", { name: pl["ai.cancel"] });
    press();
    expect(onClose).not.toHaveBeenCalled();
  });
});
