// GO14: probes for the views that opened after the first matrix (AI, exploration, tokens, review, connections, handoff).
// Each one works on the real component the way a person does and compares what is stored before and after.

import * as React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { vi } from "vitest";
import { DocumentStore, createOwnerActor, parseId, type Component, type Document, type Operation, type Token } from "@layouthero/core";
import { SAMPLE_EXTENSION_MANIFEST } from "@layouthero/platform/src/extensions.ts";
import { ProviderError, ProviderErrorCode } from "@layouthero/provider";
import type { RustRenderer } from "@layouthero/renderer";
import { AiAssistDock } from "../ai/AiAssistDock.tsx";
import { AiModelSettingsEditor } from "../ai/AiModelSettingsEditor.tsx";
import { readAiMemory } from "../ai/aiMemory.ts";
import { getAiProfilesSnapshot, saveAiProfile } from "../ai/aiProfiles.ts";
import { installFakeAi, resetFakeAi } from "../ai/aiTest.fixture.ts";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { buttonComponent, instanceOf, makeDsDoc } from "../canvas/dsUi.fixture.tsx";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext.ts";
import { readInstalled } from "../extensions/extensionStore.ts";
import { getMcpServersSnapshot, resetMcpServersCacheForTests } from "../mcp/mcpServers.ts";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests } from "../preferences.ts";
import { SettingsConnections } from "../routes/Connections.tsx";
import { Deliver } from "../routes/Deliver.tsx";
import { openDeliverPart } from "../test/deliverView.ts";
import { Explore } from "../routes/Explore.tsx";
import { Plan } from "../routes/Plan.tsx";
import { Play, type PlayRasterize } from "../routes/Play.tsx";
import { ProjectDesign } from "../routes/ProjectDesign.tsx";
import { Review } from "../routes/Review.tsx";
import { createCheckpointRepository, createProjectSession } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { openConnection } from "../test/connections.ts";
import { fromProjectMenu } from "../test/designBar.ts";
import { startOpenAiStub } from "../test/openaiStubServer.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import type { EffectPlace, ProbeObservation } from "./routeAcceptance.ts";

// --- effects -----------------------------------------------------------------

/** Counters and times move by themselves: a change of these alone is no effect. */
const COUNTERS = new Set(["revision", "updated_at", "created_at", "at", "version"]);
const content = (value: unknown): string =>
  JSON.stringify(value === undefined ? null : value, (key, entry: unknown) => (COUNTERS.has(key) ? undefined : entry));

let seen: EffectPlace[] = [];

/** Says where a probe read what it changed. Throws when nothing but a counter is different. */
export function effect(place: EffectPlace, before: unknown, after: unknown): void {
  if (content(before) === content(after)) throw new Error(`no effect in the ${place}`);
  if (!seen.includes(place)) seen.push(place);
}

/** The effects since the last call, for the runner. */
export function takeEffects(): EffectPlace[] {
  const found = seen;
  seen = [];
  return found;
}

function check(condition: unknown, what: string): void {
  if (!condition) throw new Error(`not observed: ${what}`);
}

const click = (element: Element) => fireEvent.click(element);
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => click(screen.getByRole("button", { name }));

// --- a project in a database -------------------------------------------------

/** A project in the database of a browser (in memory), with the stages of the app on their addresses. */
async function openProject(initialDocument: Document) {
  const env = new MockIndexedDbEnvironment();
  const bus = createMockBroadcastChannelBus();
  const repositoryFor = (tabId: string) =>
    createCheckpointRepository({ dbName: "layouthero-go14-stages", tabId, indexedDB: env.factory, broadcastChannelFactory: bus });
  const repository = repositoryFor("tab-go14");
  const created = await repository.createProject({ projectId: "proj-go14-stage", title: "GO14 stage", initialDocument });
  if (!created.ok) throw new Error(created.error.message);
  const { projectId } = created.value;
  const session = createProjectSession({ repository, projectId, initialProject: created.value, autosaveDebounceMs: 0 });
  const commands = new DocumentStore({ document: created.value.document, defaultActor: createOwnerActor("owner-go14") });
  const project: LocalProject = { opened: created.value, commands, session };
  const reader = repositoryFor("tab-go14-reader");
  return {
    commands,
    projectId,
    pageId: created.value.document.manifest.pages[0]!.id.value,
    nodes: () => commands.getDocument().manifest.pages[0]!.nodes,
    /** The document as another tab reads it after the pending save. */
    async stored(): Promise<Document> {
      const saved = await session.save();
      if (!saved.ok) throw new Error(saved.error.message);
      const opened = await reader.open(projectId);
      if (!opened.ok) throw new Error(opened.error.message);
      return opened.value.document;
    },
    async storedBrief(): Promise<unknown> {
      const brief = await reader.getProjectBrief(projectId);
      return brief.ok ? (brief.value?.brief ?? null) : null;
    },
    show(address: string, extra: { rasterize?: PlayRasterize; loadRenderer?: () => Promise<RustRenderer> } = {}) {
      return render(
        <LocalProjectContext.Provider value={project}>
          <MemoryRouter initialEntries={[`/p/${projectId}${address}`]}>
            <Routes>
              <Route path="/p/:projectId/plan" element={<Plan />} />
              <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
              <Route path="/p/:projectId/play" element={<Play {...(extra.rasterize ? { rasterize: extra.rasterize } : {})} />} />
              <Route path="/p/:projectId/explore" element={<Explore {...(extra.loadRenderer ? { loadRenderer: extra.loadRenderer } : {})} />} />
              <Route path="/p/:projectId/review" element={<Review />} />
              <Route path="/p/:projectId/deliver" element={<Deliver />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );
    },
    async close() {
      session.dispose();
      await reader.close();
      await repository.close();
    },
  };
}
type Stage = Awaited<ReturnType<typeof openProject>>;

async function withProject(document: Document, run: (stage: Stage) => Promise<ProbeObservation>): Promise<ProbeObservation> {
  const stage = await openProject(document);
  // No engine in jsdom: the stages say so and keep working.
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in this probe"))));
  try {
    return await run(stage);
  } finally {
    vi.unstubAllGlobals();
    resetFakeAi();
    await stage.close();
  }
}

/** A component with a paint-only whitelist, and an instance of it on the page. */
const instanceLookDocument = () => {
  const card: Component = {
    id: parseId("card"),
    name: "Card",
    root_node_id: parseId("card-root"),
    nodes: [
      layer("frame", "card-root", [0, 0, 350, 300], { rgb: [255, 255, 255] }),
      layer("rect", "box", [20, 20, 240, 80], { inside: "card-root", rgb: [20, 40, 200] }),
    ],
    overrides_whitelist: ["box.paint"],
  };
  card.nodes[0]!.children.push(parseId("box"));
  return documentOf("GO14", [[
    layer("frame", "Stage", [0, 0, 390, 700], { rgb: [255, 255, 255] }),
    layer("instance", "Use", [20, 20, 350, 300], { inside: "Stage", component_ref: parseId("card") }),
  ]], [card]);
};

/** Two screens; the first has a button. */
const twoScreens = () =>
  documentOf("GO14", [[
    layer("frame", "Hero", [0, 0, 320, 200], { rgb: [255, 255, 255] }),
    layer("rect", "Button", [20, 100, 120, 48], { inside: "Hero", rgb: [30, 60, 200] }),
    layer("frame", "Cart", [400, 0, 320, 200], { rgb: [255, 255, 255] }),
  ]]);

/** Draws by the text of the document, so two documents that differ have two pictures. */
const paperRenderer = async (): Promise<RustRenderer> =>
  ({
    projectShapes(document: Document, width: number, height: number) {
      const text = JSON.stringify(document.manifest.pages[0]!.nodes);
      let sum = 0;
      for (const letter of text) sum = (sum * 31 + letter.charCodeAt(0)) & 0xff;
      return { width, height, png: new Uint8Array([137, 80, 78, 71, sum, text.length & 0xff]), nodes: [] };
    },
    dispose: () => undefined,
  }) as unknown as RustRenderer;

const paint = (id: string, r: number): Operation => ({ kind: "SetStyle", id: parseId(id), paint: { kind: "solid", r, g: 60, b: 90, a: 255 } });
const paintOf = (stage: Stage, id: string) => stage.nodes().find((node) => node.id.value === id)?.paint;

// --- probes ------------------------------------------------------------------

export const stageProbes = new Map<string, () => Promise<ProbeObservation>>();
const probe = (id: string, run: () => Promise<ProbeObservation>) => void stageProbes.set(id, run);

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const preferences = () => window.localStorage.getItem(PREFERENCES_STORAGE_KEY);

/** Settings → Connections with an answering "network". */
async function withConnections(network: typeof fetch, run: () => Promise<ProbeObservation>): Promise<ProbeObservation> {
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  resetMcpServersCacheForTests();
  vi.stubGlobal("fetch", network);
  try {
    render(<SettingsConnections />);
    return await run();
  } finally {
    vi.unstubAllGlobals();
    window.localStorage.clear();
    resetPreferencesCacheForTests();
    resetMcpServersCacheForTests();
  }
}
const tone = (id: string) => screen.getByTestId(`connection-entry-${id}`).getAttribute("data-tone");

function addOllama(): void {
  type("Typ API serwera", "openai-chat");
  type("Serwer lokalny", "ollama");
  type("Nazwa na liście", "Ollama lokalnie");
}

probe("connectModel", async () => {
  const network = vi.fn(async (_url: string) => response({ object: "list", data: [{ id: "llama3.2" }, { id: "qwen2.5-coder" }] }));
  return withConnections(network as unknown as typeof fetch, async () => {
    const before = preferences();
    check(tone("model") === "none", "no model at first");
    addOllama();
    press("Pobierz listę modeli");
    fireEvent.change(await screen.findByTestId("local-model-list"), { target: { value: "qwen2.5-coder" } });
    press("Dodaj model i sprawdź połączenie");
    await waitFor(() => check(tone("model") === "good", "connected only after a good answer"));
    const [saved] = getAiProfilesSnapshot().profiles;
    check(saved?.model === "qwen2.5-coder" && saved.endpoint === "http://127.0.0.1:11434", "the chosen model is stored");
    check(network.mock.calls.every(([url]) => url === "http://127.0.0.1:11434/v1/models"), "only the server on this computer is asked");
    effect("settings", before, preferences());
    return {
      entry: "Settings → Connections → model on this computer",
      change: `model ${saved!.model} picked from the list of the server and stored as the chosen profile`,
      output: `state "connected" after ${network.mock.calls.length} answered GET /v1/models`,
    };
  });
});

probe("providerDiagnostics", async () => {
  let status = 401;
  const network = vi.fn(async () => (status === 200 ? response({ object: "list", data: [{ id: "m" }] }) : response({ error: "secret-detail" }, status)));
  return withConnections(network as unknown as typeof fetch, async () => {
    addOllama();
    type("Model", "m");
    press("Dodaj model i sprawdź połączenie");
    const alert = await screen.findByTestId("local-model-error");
    check(alert.textContent?.includes("Serwer wymaga klucza API"), "a missing key is said in words");
    check(!alert.textContent?.includes("secret-detail"), "the answer of the server is not repeated");
    check(getAiProfilesSnapshot().activeId === null, "a profile that failed is not chosen");
    const failed = preferences();
    check(failed?.includes("401"), "the failure is stored with the profile");
    status = 200;
    press(/^Sprawdź połączenie/);
    await waitFor(() => check(preferences() !== failed && !preferences()?.includes("401"), "a good test replaces the failure"));
    const good = preferences();
    effect("settings", failed, good);
    press(/^Usuń/);
    check(getAiProfilesSnapshot().profiles.length === 0, "the profile is removed");
    effect("settings", good, preferences());
    return {
      entry: "Settings → Connections → model on this computer",
      change: "test failed with 401, then passed; the profile was removed",
      output: "stored state failed (401) → connected → no profile",
    };
  });
});

// A server of tools that answers the protocol; it counts the calls of tools.
function toolServer(answerTo: (tool: string) => unknown = () => ({ content: [{ type: "text", text: "all good" }] })) {
  const calls: string[] = [];
  const network = (async (_url: string, init: RequestInit) => {
    const { id, method, params } = JSON.parse(String(init.body)) as { id: number; method: string; params?: { name?: string } };
    calls.push(method);
    const result =
      method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} } }
      : method === "tools/list" ? { tools: [{ name: "status", description: "Server status", inputSchema: { type: "object" } }] }
      : answerTo(params?.name ?? "");
    const text = JSON.stringify({ jsonrpc: "2.0", id, result });
    return { status: 200, type: "basic", headers: { get: () => null }, text: async () => text } as unknown as Response;
  }) as unknown as typeof fetch;
  return { network, toolCalls: () => calls.filter((method) => method === "tools/call").length };
}

async function addToolServer(): Promise<void> {
  openConnection("mcp");
  const card = within(screen.getByTestId("mcp-servers"));
  fireEvent.change(card.getByLabelText("Nazwa serwera"), { target: { value: "Local tools" } });
  fireEvent.change(card.getByLabelText("Adres serwera"), { target: { value: "http://127.0.0.1:7777/mcp" } });
  click(card.getByRole("button", { name: "Dodaj serwer" }));
  click(card.getByRole("button", { name: /Sprawdź połączenie/ }));
  await screen.findByLabelText("Uprawnienie narzędzia status");
}
const mcpServer = () => getMcpServersSnapshot().servers[0]!;

probe("connectionCenter", async () => {
  const { network } = toolServer();
  return withConnections(network, async () => {
    const before = preferences();
    check(tone("mcp") === "none", "no server at first");
    await addToolServer();
    await waitFor(() => check(tone("mcp") === "good", "the list says that the server works"));
    const connected = preferences();
    effect("settings", before, connected);
    press(/^Wyłącz/);
    check(mcpServer().enabled === false && mcpServer().tools === undefined, "a turned off server has no tools");
    check(tone("mcp") !== "good", "the list no longer calls it connected");
    effect("settings", connected, preferences());
    return {
      entry: "Settings → Connections, list of connections",
      change: "a server added and tested, then turned off; both stored",
      output: "state none → connected → off, tools of the server removed",
    };
  });
});

probe("mcpClient", async () => {
  const server = toolServer();
  return withConnections(server.network, async () => {
    const before = preferences();
    await addToolServer();
    check(mcpServer().tools?.map((tool) => tool.name).join() === "status", "tools are discovered and stored");
    effect("settings", before, preferences());
    press(/Wywołaj bez argumentów/);
    const consent = await screen.findByTestId("mcp-consent");
    check(server.toolCalls() === 0, "nothing is called before the consent");
    click(within(consent).getByRole("button", { name: "Pozwól raz" }));
    const text = (await screen.findByTestId("mcp-result-text")).textContent;
    check(text?.includes("all good"), "the result is shown as text");
    effect("request", 0, server.toolCalls());
    return {
      entry: "Settings → Connections → tool servers",
      change: "server added, its tool list stored, one call allowed once",
      output: `tools/call sent ${server.toolCalls()} time(s), after the consent; result "${text}"`,
    };
  });
});

probe("mcpTrust", async () => {
  const server = toolServer();
  return withConnections(server.network, async () => {
    await addToolServer();
    const asked = preferences();
    const permission = screen.getByLabelText("Uprawnienie narzędzia status");
    fireEvent.change(permission, { target: { value: "deny" } });
    check(mcpServer().toolPermissions?.status === "deny", "the refusal is stored");
    effect("settings", asked, preferences());
    press(/Wywołaj bez argumentów/);
    check((await screen.findByTestId("mcp-result-error")).textContent?.includes("zablokowane"), "a refused tool says so");
    check(server.toolCalls() === 0, "a refused tool is not called");
    fireEvent.change(permission, { target: { value: "allow" } });
    press(/Wywołaj bez argumentów/);
    await screen.findByTestId("mcp-result-text");
    effect("request", 0, server.toolCalls());
    const allowed = preferences();
    press(/^Usuń/);
    check(getMcpServersSnapshot().servers.length === 0, "the server is gone with its permissions");
    effect("settings", allowed, preferences());
    return {
      entry: "Settings → Connections → tool servers, permission of a tool",
      change: "permission ask → deny → allow, then the server removed; all stored",
      output: `denied: no call; allowed: ${server.toolCalls()} call; removed: no permission left`,
    };
  });
});

probe("agentPermissions", async () => {
  const document = twoScreens();
  return withProject(document, async (stage) => {
    let sent = 0;
    installFakeAi(() => {
      sent += 1;
      return { proposal_id: "p", summary: "Pomaluj", operations: [paint("Hero", 10)] };
    });
    stage.show("/review");
    const before = await stage.stored();
    press("Zaproponuj zmianę");
    await screen.findByTestId("ai-proposal", {}, { timeout: 5000 });
    check(sent === 1 && content(await stage.stored()) === content(before), "a model may propose, never write");
    press("Zatwierdź operację 1");
    await waitFor(() => check((paintOf(stage, "Hero") as { r?: number }).r === 10, "the approved operation is applied"));
    effect("database", before, await stage.stored());
    // The consent for the context is given here and taken back here.
    await waitFor(() => check(screen.getByTestId("context-summary").textContent?.startsWith("Wersja 2 "), "the list is made again for the new revision"));
    press("Zezwól na kontekst");
    await waitFor(() => check(screen.getByTestId("context-consent").textContent?.includes("Zgoda ważna"), "consent given"));
    press(/^(Cofnij|Wycofaj|Odwołaj) zgodę/);
    await waitFor(() => check(!screen.getByTestId("context-consent").textContent?.includes("Zgoda ważna"), "consent taken back"));
    return {
      entry: "/p/:id/review, model and consent",
      change: "a proposal changed nothing until one operation was approved; that one is stored",
      output: `1 request; consent valid, then "${screen.getByTestId("context-consent").textContent?.trim().split(" (")[0]}"`,
    };
  });
});

// The assistant as Design holds it: one command for a change, the document from the store.
function Dock({ stage, loadRenderer }: { stage: Stage; loadRenderer?: () => Promise<RustRenderer> }) {
  const [document, setDocument] = React.useState(stage.commands.getDocument());
  return (
    <MemoryRouter>
      <AiAssistDock
        document={document}
        selection={["Hero"]}
        canEdit
        onClose={() => undefined}
        onCommand={(batch) => {
          const result = applyCanvasCommand(stage.commands, batch);
          if (result.ok) setDocument(stage.commands.getDocument());
          return result;
        }}
        {...(loadRenderer ? { loadRenderer } : {})}
      />
    </MemoryRouter>
  );
}
function ask(command: string): void {
  type("Polecenie dla asystenta", command);
  press("Uruchom asystenta");
}

probe("agentWorkspace", () =>
  withProject(twoScreens(), async (stage) => {
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "Ciemniejszy ekran", operations: [paint("Hero", 40)] }));
    render(<Dock stage={stage} />);
    check(screen.getByTestId("ai-dock-selection").textContent?.includes("Hero"), "the scope is named before sending");
    check(screen.getByRole<HTMLButtonElement>("button", { name: "Uruchom asystenta" }).disabled, "no run without a command");
    const before = stage.commands.getDocument();
    ask("Przyciemnij ekran");
    await screen.findByTestId("ai-dock-proposal");
    const prompt = provider.calls[0]!.prompt;
    check(prompt.includes("Przyciemnij ekran") && prompt.includes('"selected_frames":["Hero"]'), "the request holds the command and the scope");
    check(content(stage.commands.getDocument()) === content(before), "the answer alone changes nothing");
    effect("request", 0, provider.calls.length);
    press("Zastosuj zmianę");
    check((paintOf(stage, "Hero") as { r?: number }).r === 40, "the accepted change is in the document");
    effect("document", before, stage.commands.getDocument());
    return {
      entry: "assistant beside the canvas",
      change: "command sent with the scope Hero; the proposal applied as one change",
      output: "1 request; fill of Hero rgb(40, 60, 90) after the acceptance, unchanged before it",
    };
  }));

probe("taskRun", () =>
  withProject(twoScreens(), async (stage) => {
    installFakeAi((_input, signal) =>
      new Promise((_resolve, reject) => {
        signal?.onCancel(() => reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED)));
      }));
    const before = stage.commands.getDocument();
    const runs = readAiMemory().runs;
    render(<Dock stage={stage} />);
    ask("Długie zadanie");
    await screen.findByTestId("ai-dock-running");
    await waitFor(() => check(readAiMemory().runs.length === runs.length + 1, "the run is written down when it starts"));
    press("Anuluj");
    const error = await screen.findByTestId("ai-dock-error");
    check(error.getAttribute("data-failure") === "cancelled", "the end is said as cancelled");
    check(content(stage.commands.getDocument()) === content(before), "a cancelled run changes nothing");
    await waitFor(() => check(readAiMemory().runs.at(-1)!.outcome === "failed" && readAiMemory().runs.at(-1)!.failure === "cancelled", "the stored run says that it was cancelled"));
    effect("settings", runs, readAiMemory().runs);
    return {
      entry: "assistant beside the canvas, a running task",
      change: "run written to the memory of the browser, then cancelled",
      output: `state "${error.getAttribute("data-failure")}"; document unchanged`,
    };
  }));

probe("visualDiff", () =>
  withProject(twoScreens(), async (stage) => {
    installFakeAi(() => ({
      proposal_id: "p", summary: "Szerzej",
      operations: [{ kind: "UpdateNode", id: parseId("Hero"), patch: { geometry: { x: 0, y: 0, width: 380, height: 200, rotation: 0 } } }],
    }));
    const before = stage.commands.getDocument();
    render(<Dock stage={stage} loadRenderer={paperRenderer} />);
    ask("Poszerz ekran");
    await screen.findByTestId("ai-render-pair");
    const pictures = await waitFor(() => {
      const found = screen.getAllByTestId("explore-preview-image");
      check(found.length === 2, "a picture before and one after");
      return found.map((picture) => picture.getAttribute("src") ?? picture.innerHTML);
    });
    check(pictures.every((picture) => picture.length > 0) && pictures[0] !== pictures[1], "both are drawn, and they differ");
    const changed = screen.getByTestId("ai-layer-diff").textContent;
    check(changed === "Zmieniono: Hero (położenie i rozmiar)", "the changed layer is named");
    press("Zastosuj zmianę");
    check(stage.nodes().find((node) => node.name === "Hero")?.geometry.width === 380, "what was shown is what is applied");
    effect("document", before, stage.commands.getDocument());
    return { entry: "proposal of the assistant, before and after", change: "width of Hero 320 → 380 after the comparison", output: `2 pictures; "${changed}"` };
  }));

probe("runCosts", () =>
  withProject(twoScreens(), async (stage) => {
    vi.unstubAllGlobals(); // the stub server below is asked over real HTTP on this computer
    const server = await startOpenAiStub({
      content: () => JSON.stringify({ summary: "ok", operations: [paint("Hero", 40)] }),
      usage: () => ({ prompt_tokens: 1_000_000, completion_tokens: 100_000 }),
    });
    try {
      saveAiProfile(server.profile);
      const prices = render(<AiModelSettingsEditor profile={server.profile} />);
      type(/Ceny ważne od/, "2026-12-19");
      type(/Waluta/, "TEST");
      type(/^Wejście, za/, "2");
      type(/^Wyjście, za/, "8");
      press("Zapisz ceny");
      prices.unmount();
      const runs = readAiMemory().runs;
      render(<Dock stage={stage} />);
      ask("Przyciemnij ekran");
      await screen.findByTestId("ai-dock-proposal");
      const total = screen.getByTestId("ai-task-cost").querySelector('tr[data-cost="total"]')?.textContent ?? "";
      check(total.includes("2,8 TEST"), "cost from the reported use and the entered prices");
      const used = readAiMemory().runs.at(-1)!.journal.usage.at(-1)?.usage;
      check(used?.input_tokens === 1_000_000 && used.output_tokens === 100_000, "the reported use is stored with the run");
      effect("settings", runs, readAiMemory().runs);
      return {
        entry: "assistant beside the canvas, cost of a task",
        change: "the use reported by the server is stored with the run",
        output: `1 000 000 + 100 000 tokens at the entered prices: 2,8 TEST`,
      };
    } finally {
      await server.close();
    }
  }));

probe("errorRecovery", () =>
  withProject(twoScreens(), async (stage) => {
    let down = true;
    const provider = installFakeAi(() => {
      if (down) throw new ProviderError(ProviderErrorCode.ENDPOINT_UNREACHABLE, "down");
      return { proposal_id: "p", summary: "ok", operations: [paint("Hero", 40)] };
    });
    const before = stage.commands.getDocument();
    render(<Dock stage={stage} />);
    ask("Przyciemnij ekran");
    const error = await screen.findByTestId("ai-dock-error");
    const said = error.textContent ?? "";
    check(content(stage.commands.getDocument()) === content(before), "a failed run changes nothing");
    down = false;
    press("Ponów to samo polecenie");
    await screen.findByTestId("ai-dock-proposal");
    check(provider.calls.at(-1)!.prompt.includes("Przyciemnij ekran"), "the same command is sent again");
    press("Zastosuj zmianę");
    check(screen.queryByRole("button", { name: "Zastosuj zmianę" }) === null, "it cannot be applied twice");
    check((paintOf(stage, "Hero") as { r?: number }).r === 40 && stage.commands.getRevision() === before.manifest.revision + 1, "one change in the document");
    effect("document", before, stage.commands.getDocument());
    return {
      entry: "assistant beside the canvas, after a failure",
      change: "retry sent the same command; its answer was applied once",
      output: `error "${said.slice(0, 60)}"; ${provider.calls.length} requests; fill of Hero stored once`,
    };
  }));

// --- exploration

const variantOf = (prompt: string): number => Number(/Variant (\d) of/.exec(prompt)?.[1] ?? "0");
async function explore(stage: Stage, operations: (variant: number) => Operation[]) {
  const provider = installFakeAi((request) => ({ proposal_id: "p", summary: `Wariant ${variantOf(request.prompt)}`, operations: operations(variantOf(request.prompt)) }));
  stage.show("/explore", { loadRenderer: paperRenderer });
  type("Opis zadania", "Przeprojektuj ekran");
  click(screen.getByTestId("explore-generate"));
  await screen.findByTestId("explore-results");
  return provider;
}
const shade = (variant: number) => [paint("Hero", 50 * variant)];

probe("explorationBoard", () =>
  withProject(twoScreens(), async (stage) => {
    const before = await stage.stored();
    const provider = await explore(stage, shade);
    const cards = [1, 2, 3].map((index) => screen.getByTestId(`explore-card-direction-${index}`));
    check(cards.every((card) => card.getAttribute("data-state") === "ready"), "three directions");
    check(content(await stage.stored()) === content(before), "the project stays as it was");
    click(screen.getByTestId("explore-pick-direction-2"));
    click(screen.getByTestId("explore-apply"));
    await screen.findByTestId("explore-applied");
    check((paintOf(stage, "Hero") as { r?: number }).r === 100, "the chosen direction is applied");
    effect("database", before, await stage.stored());
    return {
      entry: "/p/:id/explore",
      change: `${provider.calls.length} directions made beside the project; direction 2 applied and stored`,
      output: "3 cards ready, fill of Hero rgb(100, 60, 90)",
    };
  }));

probe("compareDirections", () =>
  withProject(twoScreens(), async (stage) => {
    const before = await stage.stored();
    await explore(stage, (variant) => (variant === 3 ? [paint("Cart", 150)] : shade(variant)));
    const rows = [...screen.getByTestId("explore-compare-table").querySelectorAll<HTMLElement>("tbody tr")].map(
      (line) => `${line.dataset.rowId}: ${[...line.querySelectorAll<HTMLElement>("td")].map((cell) => cell.dataset.status).join(", ")}`,
    );
    check(rows.includes("Hero: before, modified, modified, unchanged") && rows.includes("Cart: before, unchanged, unchanged, modified"), `what differs is named for each direction: ${rows.join("; ")}`);
    click(screen.getByTestId("explore-pick-direction-3"));
    click(screen.getByTestId("explore-apply"));
    await screen.findByTestId("explore-applied");
    check((paintOf(stage, "Cart") as { r?: number }).r === 150 && (paintOf(stage, "Hero") as { r?: number }).r === 255, "the picked one is what the table said");
    effect("database", before, await stage.stored());
    return { entry: "/p/:id/explore, comparison", change: "direction 3 picked from the comparison and stored", output: rows.join("; ") };
  }));

probe("explorationDetails", () =>
  withProject(twoScreens(), async (stage) => {
    const before = await stage.stored();
    await explore(stage, shade);
    const card = screen.getByTestId("explore-card-direction-1").textContent ?? "";
    check(card.includes("Wariant 1") && card.includes("Zachowawczy"), "the card says what the direction is about");
    click(screen.getByTestId("explore-discard-direction-2"));
    check(screen.getByTestId<HTMLInputElement>("explore-pick-direction-2").disabled, "a discarded direction can not be picked");
    check(content(await stage.stored()) === content(before), "discarding writes nothing to the project");
    click(screen.getByTestId("explore-pick-direction-1"));
    click(screen.getByTestId("explore-apply"));
    await screen.findByTestId("explore-applied");
    check((paintOf(stage, "Hero") as { r?: number }).r === 50, "the approved direction is applied, not the discarded one");
    effect("database", before, await stage.stored());
    return { entry: "/p/:id/explore, card of a direction", change: "direction 2 discarded, direction 1 approved and stored", output: "summary and the aim of the direction on its card; fill of Hero rgb(50, 60, 90)" };
  }));

const tick = (direction: number, change: string) =>
  click(within(screen.getByTestId(`explore-merge-set-direction-${direction}`)).getByRole("checkbox", { name: new RegExp(change) }));

probe("branchMerge", () =>
  withProject(twoScreens(), async (stage) => {
    const before = await stage.stored();
    await explore(stage, (variant) => (variant === 3 ? [{ kind: "UpdateNode", id: parseId("Hero"), patch: { name: "Nowy ekran" } }] : shade(variant)));
    await screen.findByTestId("explore-merge");
    tick(3, "nazwa");
    tick(1, "wypełnienie");
    await waitFor(() => check(!screen.getByTestId<HTMLButtonElement>("explore-merge-apply").disabled, "changes that do not collide can be merged"));
    click(screen.getByTestId("explore-merge-apply"));
    await screen.findByTestId("explore-applied");
    check(stage.nodes()[0]!.name === "Nowy ekran" && (paintOf(stage, "Hero") as { r?: number }).r === 50, "both chosen changes, nothing else");
    effect("database", before, await stage.stored());
    return { entry: "/p/:id/explore, merge of directions", change: "name of direction 3 and fill of direction 1 merged as one change and stored", output: "Hero is called Nowy ekran and has rgb(50, 60, 90)" };
  }));

probe("branchConflict", () =>
  withProject(twoScreens(), async (stage) => {
    const before = await stage.stored();
    await explore(stage, shade);
    await screen.findByTestId("explore-merge");
    tick(1, "wypełnienie");
    tick(2, "wypełnienie");
    const conflict = await screen.findByTestId("explore-merge-conflict");
    check(screen.getByTestId<HTMLButtonElement>("explore-merge-apply").disabled, "no merge while two changes collide");
    click(within(conflict).getByRole("radio", { name: /Kierunek 2/ }));
    await waitFor(() => check(!screen.getByTestId<HTMLButtonElement>("explore-merge-apply").disabled, "a decision opens the merge"));
    click(screen.getByTestId("explore-merge-apply"));
    await screen.findByTestId("explore-applied");
    check((paintOf(stage, "Hero") as { r?: number }).r === 100, "the decided side wins");
    effect("database", before, await stage.stored());
    return { entry: "/p/:id/explore, conflict of a merge", change: "two fills of Hero collided; direction 2 chosen, merged and stored", output: "merge blocked until the decision; fill rgb(100, 60, 90)" };
  }));

probe("newExploration", () =>
  withProject(twoScreens(), async (stage) => {
    vi.unstubAllGlobals();
    const server = await startOpenAiStub({
      content: (body) => {
        const second = body.messages.at(-1)!.content.startsWith("Drugie");
        return JSON.stringify({ summary: "ok", operations: [paint(second ? "Cart" : "Hero", second ? 200 : 100)] });
      },
      usage: () => ({ prompt_tokens: 50, completion_tokens: 10 }),
    });
    try {
      saveAiProfile(server.profile);
      const before = await stage.stored();
      stage.show("/explore", { loadRenderer: paperRenderer });
      click(screen.getByRole("radio", { name: "Kilka zadań naraz" }));
      type("Polecenie 1", "Pierwsze");
      type("Ramka 1", "Hero");
      type("Polecenie 2", "Drugie");
      type("Ramka 2", "Cart");
      type("Wspólny budżet (tokeny)", "100000");
      type("Najdłuższa odpowiedź na zadanie (tokeny)", "100");
      const posts = () => server.requests.filter((entry) => entry.method === "POST");
      check(posts().length === 0, "nothing is sent before the start");
      press("Uruchom zadania");
      const budget = (await screen.findByTestId("tasks-budget")).textContent ?? "";
      check(posts().length === 2 && posts().every((entry) => (entry.body as unknown as { max_tokens: number }).max_tokens === 100), "two requests with the limit");
      effect("request", 0, posts().length);
      await waitFor(() => check(!screen.getByTestId<HTMLButtonElement>("explore-merge-apply").disabled, "ready to merge"));
      click(screen.getByTestId("explore-merge-apply"));
      await screen.findByTestId("tasks-applied");
      check((paintOf(stage, "Hero") as { r?: number }).r === 100 && (paintOf(stage, "Cart") as { r?: number }).r === 200, "the change of each task is applied");
      effect("database", before, await stage.stored());
      return { entry: "/p/:id/explore, several tasks at once", change: "two tasks with one budget sent, their changes stored as one", output: budget.trim().slice(0, 120) };
    } finally {
      await server.close();
    }
  }));

// --- plan

async function planned(stage: Stage) {
  stage.show("/plan");
  await waitFor(() => check(screen.queryByTestId("brief-loading") === null, "the brief is loaded"));
  click(screen.getByTestId("plan-mode-edit"));
  for (const [index, title] of ["Koszyk", "Płatność"].entries()) {
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: title } });
    fireEvent.change(screen.getByTestId("requirement-new-acceptance"), { target: { value: "Pokazuje kwotę" } });
    click(screen.getByTestId("requirement-add"));
    click(await screen.findByTestId(`create-frame-req-${index + 1}`));
    await waitFor(() => check(screen.queryByTestId(`create-frame-req-${index + 1}`) === null, "the screen has its frame"));
  }
}
const blank = () => documentOf("GO14", [[]]);

probe("productMap", () =>
  withProject(blank(), async (stage) => {
    const before = await stage.stored();
    await planned(stage);
    check(stage.nodes().filter((node) => node.kind === "frame").length === 2, "a frame for each screen");
    effect("database", before, await stage.stored());
    const brief = await stage.storedBrief();
    const states = [...screen.getByTestId<HTMLSelectElement>("action-to").options];
    fireEvent.change(screen.getByTestId("action-name"), { target: { value: "Zapłać" } });
    fireEvent.change(screen.getByTestId("action-to"), { target: { value: states.find((option) => option.textContent?.includes("Płatność"))!.value } });
    click(screen.getByTestId("action-add"));
    await waitFor(async () => check(JSON.stringify(await stage.storedBrief()).includes("Zapłać"), "the connection is stored"));
    effect("database", brief, await stage.storedBrief());
    const link = screen.getByTestId("open-frame-screen-2").getAttribute("href") ?? "";
    check(/\/design\/.*\?node=/.test(link), "a screen leads to its frame on the canvas");
    return { entry: "/p/:id/plan, screens and transitions", change: "2 frames made for 2 screens; transition Zapłać between them stored in the brief", output: "each screen links to its frame in Design" };
  }));

probe("screenInventory", () =>
  withProject(blank(), async (stage) => {
    await planned(stage);
    const summary = () => screen.getByTestId("plan-state-coverage-summary").textContent ?? "";
    const missing = await screen.findByTestId("plan-coverage-create-screen-1:empty");
    const [before, counted] = [await stage.stored(), summary()];
    click(missing);
    await waitFor(() => check(summary() !== counted, "coverage is counted again"));
    check(stage.nodes().some((node) => node.name === "Koszyk – Pusto"), "the missing state has a frame");
    effect("database", before, await stage.stored());
    return { entry: "/p/:id/plan, list of screens and states", change: "frame of the missing state Pusto made for the screen Koszyk", output: `${counted.trim().slice(0, 40)} → ${summary().trim().slice(0, 40)}` };
  }));

probe("coverageMatrix", () =>
  withProject(blank(), async (stage) => {
    await planned(stage);
    const summary = () => screen.getByTestId("plan-state-coverage-summary").textContent;
    const [before, counted] = [await stage.storedBrief(), summary()];
    fireEvent.change(screen.getByTestId("plan-coverage-exception-reason-screen-1:empty"), { target: { value: "Koszyk nigdy nie jest pusty" } });
    click(screen.getByTestId("plan-coverage-exception-add-screen-1:empty"));
    await waitFor(async () => check(JSON.stringify(await stage.storedBrief()).includes("nigdy nie jest pusty"), "the exception is stored with its reason"));
    effect("database", before, await stage.storedBrief());
    check(summary() === counted && screen.getByTestId("plan-coverage-state-screen-1:empty").getAttribute("data-covered") === "false", "an exception is not coverage");
    return { entry: "/p/:id/plan, states of screens", change: "exception for the state Pusto stored with its reason", output: `state still not covered; ${counted?.trim().slice(0, 60)}` };
  }));

// --- prototype

probe("prototypeConnections", () =>
  withProject(twoScreens(), async (stage) => {
    const design = stage.show(`/design/${stage.pageId}`);
    await screen.findByRole("application", { name: "Płótno projektu" });
    click(screen.getByRole("treeitem", { name: /^Button/ }));
    click(screen.getByRole("tab", { name: "Prototyp" }));
    click(await screen.findByTestId("prototype-open-form"));
    const target = await screen.findByTestId("prototype-target");
    const before = await stage.stored();
    fireEvent.change(target, { target: { value: "Cart" } });
    click(screen.getByTestId("prototype-add"));
    await waitFor(() => check(stage.commands.getDocument().manifest.pages[0]!.prototype?.links.length === 1, "the link is in the document"));
    const after = await stage.stored();
    effect("database", before, after);
    click(screen.getByRole("tab", { name: "Właściwości" })); // the app remembers the tab; the next probes start here
    design.unmount();
    await openPlay(stage, "?frame=Hero");
    await follow("Cart");
    click(screen.getByTestId("play-back"));
    await drawn("Hero");
    return { entry: "/p/:id/design/:pageId, prototype part of the inspector", change: "click on Button → Cart stored in the page", output: "Play goes Hero → Cart and Back returns to Hero" };
  }));

const drawn = (id: string) => waitFor(() => check(screen.getByTestId("play-frame-img").getAttribute("data-frame-id") === id, `${id} is drawn`));
async function openPlay(stage: Stage, search = "") {
  const asked: string[] = [];
  const rasterize: PlayRasterize = async (frameId) => {
    asked.push(frameId);
    return { ok: true, raster: { frameId, src: "data:image/png;base64,iVBORw0KGgo=", width: 320, height: 200, scale: 2, nodeRects: { Button: { x: 20, y: 100, width: 120, height: 48 } } } };
  };
  stage.show(`/play${search}`, { rasterize });
  await drawn("Hero");
  return asked;
}
async function follow(target: string) {
  click(await waitFor(() => {
    const spot = document.querySelector('[data-testid^="play-hotspot-"]:not([data-testid*="list"]):not([data-testid*="item"])');
    check(spot, "the button of the screen can be pressed");
    return spot!;
  }));
  await drawn(target);
}

probe("presentPrototype", () => {
  const start = twoScreens();
  start.manifest.pages[0]!.prototype = {
    start_frame_id: parseId("Hero"),
    links: [{ id: parseId("l1"), source_node_id: parseId("Button"), trigger: "click", target_frame_id: parseId("Cart") }],
  };
  return withProject(start, async (stage) => {
    const before = await stage.stored();
    const asked = await openPlay(stage);
    const atStart = [...asked];
    await follow("Cart");
    effect("request", atStart, asked);
    click(screen.getByTestId("play-restart"));
    await drawn("Hero");
    check(content(await stage.stored()) === content(before), "walking through the prototype writes nothing");
    return { entry: "/p/:id/play from the stored start screen", change: "none stored: Hero → Cart by the button, Restart → Hero", output: "the engine is asked for Hero, then Cart; the stored project is the same" };
  });
});

// --- tokens and library

const tokens = (): Token[] => [
  { id: parseId("t-heading"), name: "type.heading", kind: { kind: "typography" }, value: { font_family: "Inter", font_size: 24, line_height: 32, font_weight: 400 }, alias: null },
  { id: parseId("t-gap"), name: "space.gap", kind: { kind: "spacing" }, value: 16, alias: null },
];
const tokenDocument = () =>
  documentOf("GO14", [[
    layer("frame", "Card", [0, 0, 320, 200], { layout: { kind: "column", gap: 16, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" }, token_bindings: { gap: parseId("t-gap") } }),
    layer("text", "Title", [8, 8, 200, 40], { inside: "Card", rgb: [200, 40, 40], ...words("Oferta", 24), token_bindings: { typography: parseId("t-heading") } }),
    layer("rect", "Line", [8, 60, 200, 4], { inside: "Card", rgb: [200, 40, 40] }),
  ]], [], tokens());

async function openLibrary(stage: Stage, part?: string) {
  stage.show(`/design/${stage.pageId}`);
  await screen.findByRole("application", { name: "Płótno projektu" });
  click(screen.getByRole("tab", { name: "Biblioteka" }));
  if (!part) return;
  const list = screen.getByTestId("library-section");
  fireEvent.change(list, { target: { value: within(list).getByRole<HTMLOptionElement>("option", { name: part }).value } });
}
const tokenValue = (stage: Stage, id: string) => stage.commands.getDocument().tokens.find((token) => token.id.value === id)?.value;

probe("typographyTokens", () =>
  withProject(tokenDocument(), async (stage) => {
    await openLibrary(stage, "Typografia");
    const before = await stage.stored();
    press(/type\.heading/);
    type("Rozmiar czcionki (px)", "32");
    press("Zapisz typografię");
    await waitFor(() => check((tokenValue(stage, "t-heading") as { font_size: number }).font_size === 32, "the size is in the token"));
    const title = stage.nodes().find((node) => node.name === "Title")!;
    check(title.text?.characters === "Oferta" && title.token_bindings?.typography?.value === "t-heading", "the text keeps its words and its style");
    effect("database", before, await stage.stored());
    return { entry: "Library → Typography", change: "type.heading 24 → 32 px stored", output: "the bound text Title keeps its words and the style" };
  }));

probe("spacingTokens", () =>
  withProject(tokenDocument(), async (stage) => {
    await openLibrary(stage, "Odstępy i rogi");
    const before = await stage.stored();
    const heading = content(tokenValue(stage, "t-heading"));
    press(/space\.gap/);
    type(/Wartość \(≥ 0\)/, "-8");
    press("Zapisz token");
    check(screen.getAllByRole("alert").some((alert) => alert.textContent?.includes("nie mniejszą niż 0")) && tokenValue(stage, "t-gap") === 16, "a negative space is refused");
    type(/Wartość \(≥ 0\)/, "24");
    press("Zapisz token");
    await waitFor(() => check(tokenValue(stage, "t-gap") === 24, "the space is in the token"));
    check(stage.nodes().find((node) => node.name === "Card")!.token_bindings?.gap?.value === "t-gap", "the layout stays bound");
    check(content(tokenValue(stage, "t-heading")) === heading && stage.commands.getDocument().tokens.length === 2, "the other token did not change");
    effect("database", before, await stage.stored());
    return { entry: "Library → Spacing and radius", change: "space.gap 16 → 24 stored; -8 refused", output: "Card is still bound to the token; the other tokens did not change" };
  }));

probe("tokenAudit", () =>
  withProject(tokenDocument(), async (stage) => {
    await openLibrary(stage);
    const counter = within(screen.getByTestId("library-overview-counts")).getByRole("button", { name: /Kolory bez tokenu/ });
    const counted = counter.textContent ?? "";
    const before = await stage.stored();
    click(counter);
    const entry = screen.getAllByTestId("unlinked-color").find((row) => row.getAttribute("data-hex") === "#C82828")!;
    click(within(entry).getByRole("button", { name: /^Utwórz token/ }));
    await waitFor(() => check(stage.nodes().filter((node) => node.token_bindings?.fill).length === 2, "both layers are linked"));
    effect("database", before, await stage.stored());
    return { entry: "Library → overview, colors without a token", change: "one token made from #C82828 and linked to both layers in one step", output: `"${counted.trim()}" before; 2 layers linked` };
  }));

const componentDocument = () =>
  makeDsDoc({
    components: [buttonComponent()],
    nodes: [
      instanceOf("inst-a", "comp-btn", { name: "Primary CTA", variant: { tone: "primary", state: "default" } }),
      instanceOf("inst-b", "comp-btn", { name: "Secondary CTA", variant: { tone: "secondary", state: "default" } }),
    ],
  });

probe("componentMapping", () =>
  withProject(componentDocument(), async (stage) => {
    await openLibrary(stage, "Wersje i kod");
    type("Numer nowej wersji", "v1");
    press("Opublikuj wersję");
    const before = await stage.stored();
    type("Kontrakt kodu (JSON)", JSON.stringify([{ component_id: "comp-btn", variants: [{ tone: "primary", state: "default" }], properties: [{ name: "label", type: "text" }] }]));
    const preview = screen.getByTestId("code-consistency-preview").textContent ?? "";
    check(preview.includes("tone=secondary, state=default") && preview.includes("Secondary CTA"), "what the code lacks is named with its instance");
    press("Zapisz wynik porównania");
    await waitFor(() => check(stage.commands.getDocument().library?.code_consistency?.verified, "the result is in the document"));
    effect("database", before, await stage.stored());
    return { entry: "Library → versions and code", change: "comparison of the library v1 with a pasted code contract stored", output: "missing in code: tone=secondary, state=default, used by Secondary CTA" };
  }));

// --- review

const reviewDocument = () =>
  documentOf("GO14", [[
    layer("text", "Caption", [0, 0, 120, 24], { rgb: [0x77, 0x77, 0x77], ...words("Caption", 14) }),
    layer("frame", "Photo", [0, 60, 200, 60], { surface: { fills: [{ id: "i", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "sha256:x", status: "ok" } }] } as never }),
    layer("text", "On photo", [0, 0, 120, 24], { inside: "Photo", rgb: [255, 255, 255], ...words("On photo", 14) }),
  ]]);
const findingOf = (rule: string, name: string) => screen.getAllByTestId("finding").find((row) => row.getAttribute("data-rule") === rule && row.textContent?.includes(name));

probe("accessibilityReview", () =>
  withProject(reviewDocument(), async (stage) => {
    stage.show("/review");
    await screen.findByTestId("quality-summary");
    const low = findingOf("CONTRAST_LOW", "Caption");
    check(low && within(low).getByTestId("finding-contrast"), "the pair of colors and its ratio");
    const manual = findingOf("CONTRAST_MANUAL_REVIEW", "On photo");
    check(manual?.getAttribute("data-review-state") === "manual", "text on a picture waits for a person");
    const before = await stage.stored();
    click(within(manual!).getByTestId("finding-mark-reviewed"));
    await waitFor(() => check(stage.commands.getDocument().quality_reviews?.length === 1, "the mark is in the document"));
    effect("database", before, await stage.stored());
    return {
      entry: "/p/:id/review, findings about contrast",
      change: "text on a picture marked as checked by a person; stored with the layer",
      output: within(low!).getByTestId("finding-contrast").textContent?.trim().slice(0, 120) ?? "",
    };
  }));

probe("reviewFindings", () =>
  withProject(reviewDocument(), async (stage) => {
    stage.show("/review");
    await screen.findByTestId("fix-open-all");
    const before = await stage.stored();
    const count = screen.getAllByTestId("finding").length;
    click(screen.getByTestId("fix-open-all"));
    click(within(screen.getByTestId("fix-preview")).getByTestId("fix-apply"));
    const status = (await screen.findByTestId("fix-result-status")).textContent ?? "";
    await waitFor(() => check(screen.getAllByTestId("finding").length < count, "the audit ran again and has fewer findings"));
    check(findingOf("CONTRAST_LOW", "Caption") === undefined, "the repaired finding is gone");
    check(findingOf("CONTRAST_MANUAL_REVIEW", "On photo"), "what needs a person stays open");
    effect("database", before, await stage.stored());
    return { entry: "/p/:id/review, findings and repairs", change: "the safe repair of a low contrast applied and stored", output: `${status.trim().slice(0, 80)}; ${count} → ${screen.getAllByTestId("finding").length} findings, the manual one stays` };
  }));

// --- extensions

probe("extensionPermissions", () =>
  withProject(twoScreens(), async (stage) => {
    const rules = (entries: unknown[], revision: number) => ({ schema: "layouthero-extension-revocation-v1", revision, issuedAt: "2026-01-01T00:00:00.000Z", entries });
    let list = rules([], 1);
    vi.stubGlobal("fetch", vi.fn(async () => response(list)));
    stage.show("/review");
    const card = within(await screen.findByTestId("extensions"));
    const before = readInstalled(stage.projectId);
    check(before === null, "not installed at first");
    const install = card.getByRole("button", { name: "Zainstaluj w tym projekcie" });
    await waitFor(() => check(!(install as HTMLButtonElement).disabled, "the rules of trust are checked first"));
    for (const box of card.getAllByRole("checkbox")) click(box); // nothing is granted unless a person ticks it
    click(install);
    const installed = readInstalled(stage.projectId);
    check(installed?.enabled && installed.version === SAMPLE_EXTENSION_MANIFEST.version, "installed for this project only");
    effect("settings", before, installed);
    const permission = card.getAllByRole<HTMLInputElement>("checkbox").find((box) => box.checked)!;
    click(permission);
    const limited = readInstalled(stage.projectId);
    check(limited!.granted.length === installed!.granted.length - 1, "one permission is taken back");
    effect("settings", installed, limited);
    list = rules([{ id: "r1", extensionId: SAMPLE_EXTENSION_MANIFEST.id, version: SAMPLE_EXTENSION_MANIFEST.version, reason: "test", revokedAt: "2026-01-01T00:00:00.000Z", revokedBy: "maintainer" }], 2);
    click(card.getByRole("button", { name: /Sprawdź/ }));
    await waitFor(() => check(card.getAllByRole<HTMLInputElement>("checkbox").every((box) => box.disabled || !box.checked), "a withdrawn version has no permissions"));
    click(card.getByRole("button", { name: "Odinstaluj" }));
    check(readInstalled(stage.projectId) === null, "gone from the project");
    return {
      entry: "/p/:id/review, extensions",
      change: `sample extension installed with ${installed!.granted.length} permissions, one taken back, uninstalled; each stored for the project`,
      output: "withdrawn version: no permission left",
    };
  }));

// --- deliver

/** Catches what a person would get as a file. */
/** Files the app gives to the browser, instead of a download. */
export function catchFiles() {
  const blobs: Blob[] = [];
  const names: string[] = [];
  const [create, revoke] = [URL.createObjectURL, URL.revokeObjectURL];
  URL.createObjectURL = (blob) => `blob:go14-${blobs.push(blob as Blob)}`;
  URL.revokeObjectURL = () => undefined;
  const spy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  return {
    names,
    text: () => new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blobs.at(-1)!);
    }),
    end: () => {
      spy.mockRestore();
      URL.createObjectURL = create;
      URL.revokeObjectURL = revoke;
    },
  };
}

probe("handoffPackage", () =>
  withProject(reviewDocument(), async (stage) => {
    const files = catchFiles();
    try {
      stage.show("/deliver");
      await screen.findByTestId("export-files", {}, { timeout: 5000 });
      click(within(document.querySelector<HTMLElement>('[data-role="handoff"]')!).getByRole("button"));
      const report = JSON.parse(await files.text()) as Record<string, unknown>;
      const text = JSON.stringify(report);
      check(text.includes('"revision":1') || text.includes('"documentRevision":1'), "the report names the revision");
      check(text.includes("CONTRAST_LOW"), "open findings are in the report");
      effect("file", null, report);
      return { entry: "/p/:id/deliver, report for the next person", change: `file ${files.names.at(-1)} downloaded`, output: `revision 1, status ${String(report.status)}, open findings with their layers` };
    } finally {
      files.end();
    }
  }));

probe("inspectCode", () =>
  withProject(reviewDocument(), async (stage) => {
    const files = catchFiles();
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void (copied = text) } });
    try {
      stage.show("/deliver");
      openDeliverPart("code");
      const select = (await screen.findByTestId("code-layer-select", {}, { timeout: 5000 })) as HTMLSelectElement;
      fireEvent.change(select, { target: { value: [...select.options].find((option) => option.textContent === "Photo")!.value } });
      press("Kopiuj CSS");
      await waitFor(() => check(copied.length > 0, "the rule is on the clipboard"));
      openDeliverPart("export");
      click(within(screen.getAllByTestId("export-file-css")[0]!).getByRole("button"));
      check((await files.text()).includes(copied.trim()), "the same rule is in the exported file");
      effect("file", "", copied);
      return { entry: "/p/:id/deliver, code of a layer", change: "CSS of the layer Photo copied", output: `${copied.split("\n")[0]} is the same text as in the exported CSS file` };
    } finally {
      files.end();
      Reflect.deleteProperty(navigator, "clipboard");
    }
  }));

// --- probes of the first matrix that saw only a callback or words ----------------

function svgFile(name: string, text: string): File {
  const file = new File([text], name, { type: "image/svg+xml" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(text).buffer });
  return file;
}
const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#1e3cc8"/></svg>';
/** Text keeps a drawing whole, so it comes in as one picture. */
const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><text y="12">Logo</text></svg>';

async function chooseFile(file: File): Promise<HTMLButtonElement> {
  const wizard = await screen.findByRole("dialog", { name: "Importuj plik" });
  fireEvent.change(wizard.querySelector("input[type=file]")!, { target: { files: [file] } });
  return within(wizard).findByRole<HTMLButtonElement>("button", { name: "Potwierdź import" });
}

probe("importWizard", () =>
  withProject(twoScreens(), async (stage) => {
    stage.show(`/design/${stage.pageId}`);
    await screen.findByRole("application", { name: "Płótno projektu" });
    const before = await stage.stored();
    fromProjectMenu("Importuj…");
    const refused = await chooseFile(svgFile("bad.svg", "not an svg"));
    const diagnostic = (await screen.findByText(/Nieprawidłowy format SVG|nie może zostać zaimportowany/)).textContent;
    check(refused.disabled, "a broken file can not be confirmed");
    press("Anuluj");
    check(content(await stage.stored()) === content(before), "cancel leaves the project as it was");
    fromProjectMenu("Importuj…");
    const confirm = await chooseFile(svgFile("znak.svg", drawing));
    await waitFor(() => check(!confirm.disabled, "a good file can be confirmed"));
    check(content(await stage.stored()) === content(before), "nothing is written before the confirmation");
    click(confirm);
    await waitFor(() => check(stage.nodes().length > before.manifest.pages[0]!.nodes.length, "the layers are in the document"));
    const after = await stage.stored();
    effect("database", before, after);
    const added = after.manifest.pages[0]!.nodes.slice(before.manifest.pages[0]!.nodes.length).map((node) => `${node.name} (${node.kind})`);
    return {
      entry: "/p/:id/design/:pageId, Projekt → Importuj",
      change: `layers ${added.join(", ")} stored after the confirmation, none after a broken file or Cancel`,
      output: `diagnostic of the broken file: ${diagnostic}`,
    };
  }));

probe("assetBrowser", () =>
  withProject(twoScreens(), async (stage) => {
    stage.show(`/design/${stage.pageId}`);
    await screen.findByRole("application", { name: "Płótno projektu" });
    fromProjectMenu("Importuj…");
    const confirm = await chooseFile(svgFile("logo.svg", picture));
    await waitFor(() => check(!confirm.disabled, "a good file can be confirmed"));
    click(confirm);
    const pictures = () => stage.nodes().filter((node) => node.asset_ref);
    await waitFor(() => check(pictures().length === 1, "the picture is placed once"));
    const before = await stage.stored();
    fromProjectMenu("Zasoby…");
    const browser = within(await screen.findByRole("dialog", { name: "Przeglądarka zasobów" }));
    fireEvent.change(browser.getByLabelText("Szukaj zasobów"), { target: { value: "brak takiego" } });
    check(!browser.queryByRole("button", { name: /^Umieść/ }), "the search hides what does not match");
    fireEvent.change(browser.getByLabelText("Szukaj zasobów"), { target: { value: "" } });
    click(browser.getByRole("button", { name: /^Umieść/ }));
    await waitFor(() => check(pictures().length === 2, "the asset is placed again"));
    const [first, second] = pictures();
    check(first!.asset_ref === second!.asset_ref, "both layers use the same asset");
    effect("database", before, await stage.stored());
    return {
      entry: "/p/:id/design/:pageId, Projekt → Zasoby",
      change: "asset placed as a second layer and stored",
      output: "2 layers with the same asset hash; a search without a match shows none",
    };
  }));

probe("contextComposer", () =>
  withProject(twoScreens(), async (stage) => {
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "Pomaluj", operations: [paint("Hero", 10)] }));
    const review = stage.show("/review");
    await screen.findByTestId("context-summary");
    press("Zaproponuj zmianę");
    await screen.findByTestId("ai-proposal", {}, { timeout: 5000 });
    check(provider.calls[0]!.prompt.includes('"Button"'), "at first the model gets the button of the screen");
    review.unmount();
    // A person hides the layer with the eye in the list of layers.
    const design = stage.show(`/design/${stage.pageId}`);
    await screen.findByRole("application", { name: "Płótno projektu" });
    press("Ukryj Button");
    await waitFor(() => check(stage.nodes().find((node) => node.name === "Button")?.visible === false, "the layer is hidden"));
    design.unmount();
    stage.show("/review");
    await screen.findByTestId("context-summary");
    press("Zaproponuj zmianę");
    await screen.findByTestId("ai-proposal", {}, { timeout: 5000 });
    check(!provider.calls[1]!.prompt.includes("Button"), "a hidden layer is not in the request");
    effect("request", provider.calls[0]!.prompt, provider.calls[1]!.prompt);
    return {
      entry: "/p/:id/review, what the model gets",
      change: "layer Button hidden between two requests for the same screen",
      output: "Button is in the first request and nowhere in the second",
    };
  }));

probe("qualityOverview", () =>
  withProject(reviewDocument(), async (stage) => {
    installFakeAi(() => ({ proposal_id: "p", summary: "Pomaluj", operations: [paint(stage.nodes()[0]!.id.value, 10)] }));
    stage.show("/review");
    await screen.findByTestId("quality-summary", {}, { timeout: 5000 });
    const findings = screen.getAllByTestId("finding").length;
    check(!screen.queryByTestId("quality-stale"), "a fresh report");
    press("Zaproponuj zmianę");
    await screen.findByTestId("ai-proposal", {}, { timeout: 5000 });
    press("Zatwierdź operację 1");
    const stale = (await screen.findByTestId("quality-stale")).textContent;
    click(screen.getByTestId("quality-audit-run"));
    await waitFor(() => check(!screen.queryByTestId("quality-stale"), "a new report is fresh again"));
    const summary = screen.getByTestId("quality-summary").textContent;
    check(summary?.includes("2"), "the new report names revision 2");
    return {
      entry: "/p/:id/review, quality audit",
      change: "none stored: the report of revision 1 is out of date after a change, the next one is for revision 2",
      output: `${findings} finding(s); "${stale?.slice(0, 80)}"; "${summary?.slice(0, 80)}"`,
    };
  }));

probe("instanceLook", () =>
  withProject(instanceLookDocument(), async (stage) => {
    stage.show(`/design/${stage.pageId}`);
    await screen.findByRole("application", { name: "Płótno projektu" });
    click(screen.getByRole("treeitem", { name: /^Use/ }));
    const tree = await screen.findByTestId("instance-look-tree");
    click(within(tree).getByRole("treeitem", { name: /^box/ }));
    const before = await stage.stored();
    click(await screen.findByRole("button", { name: "Dodaj wypełnienie" }));
    const colour = screen.getByRole("textbox", { name: "Wypełnienie 1: kolor" });
    fireEvent.change(colour, { target: { value: "#0AA040" } });
    fireEvent.blur(colour);
    const overrides = () => (stage.nodes().find((node) => node.name === "Use")?.overrides ?? {}) as Record<string, unknown>;
    await waitFor(() => check(Object.keys(overrides()).some((key) => key === "box.surface.fills"), "the fill is stored as a look value"));
    const fills = overrides()["box.surface.fills"] as Array<{ paint: { color: { r: number; g: number; b: number } } }>;
    check(fills[0]?.paint.color.r === 10 && fills[0]?.paint.color.g === 160, "the colour the person picked is stored");
    effect("database", before, await stage.stored());
    return {
      entry: "/p/:id/design/:pageId, inspector of an instance",
      change: "fill of the instance's box set to #0AA040 as box.surface.fills",
      output: "the override is stored on the instance; the component keeps its own fill",
    };
  }));

probe("exportDiagnostics", () =>
  withProject(reviewDocument(), async (stage) => {
    const files = catchFiles();
    try {
      stage.show("/deliver");
      const list = await screen.findByTestId("export-files", {}, { timeout: 5000 });
      openDeliverPart("export");
      click(within(screen.getAllByTestId("export-file-css")[0]!).getByRole("button"));
      const first = await files.text();
      act(() => void stage.commands.applyBatch({ expected_revision: 1, operations: [paint(stage.nodes()[0]!.id.value, 10)] }));
      click(screen.getByTestId("deliver-generate-export"));
      await waitFor(() => check(/wersja 2/.test(screen.getByTestId("deliver-status").textContent ?? ""), "files of revision 2"));
      openDeliverPart("export");
      click(within(screen.getAllByTestId("export-file-css")[0]!).getByRole("button"));
      const second = await files.text();
      check(second.includes("rgb(10,60,90)"), "the new color is in the file");
      effect("file", first, second);
      return {
        entry: "/p/:id/deliver",
        change: `files made again after a change: ${files.names.at(-1)}`,
        output: `${within(list).getAllByRole("button").length} download control(s); the file of revision 2 has the new color`,
      };
    } finally {
      files.end();
    }
  }));
