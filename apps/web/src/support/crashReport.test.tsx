// SE07 / GO11 on the app's real path: the error screen, the preview, consent, the saved file and the
// support form. Fake people and a fake key only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "../App";
import { ViewErrorBoundary } from "../components/ViewErrorBoundary";
import { setViewFault } from "../components/viewFaultInjection";
import { clearViewFailures } from "../components/viewSafeMode";
import { pl } from "../i18n/pl.ts";
import { createCheckpointRepository } from "../storage/index";
import { MockIndexedDbEnvironment } from "../storage/__tests__/mockIndexedDb";
import {
  CRASH_REPORTS_STORAGE_KEY,
  forgetRememberedContent,
  rememberProjectContent,
  scrubStack,
} from "./crashDiagnostics";
import { SupportDialog } from "./SupportDialog";

const saved: { name: string; text: string }[] = [];
vi.mock("./downloadText", () => ({
  downloadText: (name: string, text: string) => saved.push({ name, text }),
}));

const CLIENT = "Jan Kowalski Clinic";
const LAYER = "Price list for patients";
const SECRET = "sk-test-FAKEFAKEFAKEFAKE1234";
const PATH = "/Users/anna.example/Clients/secret-plan.lhproj";
const MESSAGE = `Cannot paint ${LAYER} of ${CLIENT}: key ${SECRET} at ${PATH} "pasted paragraph" anna@example.com`;

const network = vi.fn(() => Promise.reject(new Error("no network in this test")));

function Broken(): null {
  throw new Error(MESSAGE);
}

beforeEach(async () => {
  saved.length = 0;
  localStorage.clear();
  sessionStorage.clear();
  forgetRememberedContent();
  vi.stubGlobal("indexedDB", new MockIndexedDbEnvironment().factory);
  vi.stubGlobal("fetch", network);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const repository = createCheckpointRepository();
  const created = await repository.createProject({ title: CLIENT });
  expect(created.ok).toBe(true);
  await repository.close();
  rememberProjectContent("p1", () => ({ nodes: new Map([["n1", { name: LAYER }]]) }));
});

afterEach(() => {
  setViewFault(null);
  clearViewFailures();
  network.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openReport(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole("button", { name: pl["crash.open"] }));
  return screen.findByTestId("crash-preview");
}

function expectClean(text: string): void {
  for (const forbidden of [CLIENT, "Kowalski", LAYER, SECRET, "anna.example", "secret-plan", "pasted paragraph"]) {
    expect(text).not.toContain(forbidden);
  }
}

describe("SE07 crash report from the error screen", () => {
  it("shows the exact content without secrets, paths, names or quoted text, and saves it only after consent", async () => {
    render(
      <ViewErrorBoundary scope="inspector" label="Inspektor">
        <Broken />
      </ViewErrorBoundary>,
    );
    const preview = await openReport();
    expectClean(preview.textContent!);
    expect(JSON.parse(preview.textContent!)).toMatchObject({ sent: false, view: "inspector", errorName: "Error" });
    const save = screen.getByRole("button", { name: pl["crash.save"] });
    expect(save).toBeDisabled();
    expect(localStorage.getItem(CRASH_REPORTS_STORAGE_KEY)).toBeNull();
    expect(screen.getByRole("dialog")).toHaveTextContent("Nic nie jest wysyłane");

    fireEvent.click(screen.getByRole("checkbox", { name: pl["crash.consent"] }));
    fireEvent.click(save);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.text).toBe(preview.textContent);
    expectClean(localStorage.getItem(CRASH_REPORTS_STORAGE_KEY)!);
    expect(network).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: pl["crash.withdraw"].replace("{count}", "1") }));
    expect(localStorage.getItem(CRASH_REPORTS_STORAGE_KEY)).toBeNull();
    expect(screen.getByTestId("crash-status")).toHaveTextContent(pl["crash.withdrawn"]);
  });

  it("keeps nothing when the preview is cancelled, also with Escape", async () => {
    render(
      <ViewErrorBoundary scope="panel" label="Panel">
        <Broken />
      </ViewErrorBoundary>,
    );
    await openReport();
    fireEvent.click(screen.getByRole("checkbox", { name: pl["crash.consent"] }));
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(localStorage.getItem(CRASH_REPORTS_STORAGE_KEY)).toBeNull();
    expect(saved).toHaveLength(0);
  });

  it("is offered on the whole-app error screen of the running app", async () => {
    setViewFault("shell");
    render(<App />);
    const preview = await openReport();
    expect(JSON.parse(preview.textContent!)).toMatchObject({ view: "shell", sent: false });
  });

  it("reduces a stack to code locations without addresses or folders", () => {
    const stack = [
      `Error: ${MESSAGE}`,
      "    at paint (https://design.client.example.com/assets/index-abc.js:10:5)",
      "    at /Users/anna.example/Clients/app/src/x.ts:3:1",
      "render@http://localhost:5173/src/y.tsx?t=1:7:2",
    ].join("\n");
    expect(scrubStack(stack)).toBe("at paint (index-abc.js:10:5)\nat (anonymous) (x.ts:3:1)\nat render (y.tsx:7:2)");
  });
});

describe("GO11 support form", () => {
  it("warns about a private project, blocks the save until confirmed, and only makes a file", async () => {
    render(<SupportDialog onClose={() => undefined} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(pl["supportForm.notSent"]);
    const options = within(screen.getByLabelText(pl["supportForm.category"])).getAllByRole("option");
    expect(options.map((option) => (option as HTMLOptionElement).value)).toEqual(["crash", "file_loss", "suggestion", "security_private"]);

    fireEvent.change(screen.getByLabelText(pl["supportForm.category"]), { target: { value: "file_loss" } });
    fireEvent.change(screen.getByLabelText(pl["supportForm.description"]), {
      target: { value: `Lost ${CLIENT}, "format_version": 2, key ${SECRET}, file ${PATH}` },
    });
    expect(screen.getByTestId("support-private-warning")).toHaveTextContent(pl["supportForm.looksPrivate"]);
    expect(screen.getByRole("button", { name: pl["supportForm.preview"] })).toBeDisabled();
    expect(screen.getByRole("button", { name: pl["supportForm.save"] })).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: pl["supportForm.confirmNoProject"] }));
    fireEvent.click(screen.getByRole("button", { name: pl["supportForm.preview"] }));
    const preview = await screen.findByTestId("support-preview");
    for (const forbidden of [CLIENT, SECRET, "anna.example", "secret-plan"]) expect(preview.textContent).not.toContain(forbidden);
    fireEvent.click(screen.getByRole("button", { name: pl["supportForm.save"] }));
    expect(saved[0]!.text).toBe(preview.textContent);
    expect(screen.getByTestId("support-status")).toHaveTextContent("Nie został do nikogo wysłany");
    expect(network).not.toHaveBeenCalled();
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it("opens from help with the keyboard-reachable button", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /pomoc/i }));
    fireEvent.click(await screen.findByRole("button", { name: pl["supportForm.open"] }));
    expect(screen.getByRole("dialog", { name: pl["supportForm.title"] })).toBeInTheDocument();
  });
});
