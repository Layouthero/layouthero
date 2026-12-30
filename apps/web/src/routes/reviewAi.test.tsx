import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  DocumentStore,
  canonicalJson,
  createOwnerActor,
  type Document,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Review } from "./Review";
import { FakeProvider, TEST_PROFILE, greenFrameOperations, installFakeAi, resetFakeAi } from "../ai/aiTest.fixture.ts";
import { setAiProviderFactoryForTests } from "../ai/aiPipeline.ts";
import { saveAiProfile } from "../ai/aiProfiles.ts";
import { ProviderError, ProviderErrorCode } from "@layouthero/provider";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const fixturePath = path.join(repo, "docs/acceptance/evidence/C3-05/fixture-document.json");
// The committed C3-06 evidence is regenerated only on request (C3_06_WRITE=1); a normal test run
// writes to a temp dir so it never dirties the tree (packages/mcp-slice c3-06.test.ts reads the committed file).
const evidenceDir =
  process.env.C3_06_WRITE === "1"
    ? path.join(repo, "docs/acceptance/evidence/C3-06")
    : path.join(os.tmpdir(), "layouthero-c3-06");

function loadFixture(): Document {
  return JSON.parse(fs.readFileSync(fixturePath, "utf8")) as Document;
}

afterEach(() => resetFakeAi());

describe("Review AI status during a 429/503 wait", () => {
  it("shows the wait in the status region and cancel replaces it", async () => {
    saveAiProfile(TEST_PROFILE);
    setAiProviderFactoryForTests(async (_profile, options) =>
      new FakeProvider((_input, signal) => {
        options.onBackoff?.({ status: 503, delayMs: 5_000, attempt: 2, maxRetries: 3 });
        return new Promise((_resolve, reject) => signal?.onCancel(() => reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED))));
      }),
    );
    const project: LocalProject = {
      opened: {} as LocalProject["opened"],
      commands: new DocumentStore({ document: loadFixture(), defaultActor: createOwnerActor("owner-1") }),
      session: {} as LocalProject["session"],
    };
    render(
      <LocalProjectContext.Provider value={project}>
        <Review />
      </LocalProjectContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    await waitFor(() => expect(screen.getByTestId("ai-status").textContent).toContain("Ponowna próba 2 z 3 za 5 s"));
    // The form holds "Cancel", so it stays open while the request runs.
    expect(screen.getByTestId("ai-request")).toHaveAttribute("open");
    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    await waitFor(() => expect(screen.getByTestId("ai-status").textContent).toContain("Anulowano"));
    expect(screen.queryByTestId("ai-backoff")).toBeNull();
    const run = await screen.findByTestId("ai-run");
    expect(run).toHaveTextContent("Anulowano");
    const detail = screen.getByTestId("ai-run-details");
    expect(detail).not.toHaveAttribute("open");
    expect(detail.querySelector("summary")).toHaveTextContent("Szczegóły techniczne");
    const exact = detail.querySelector("pre")!.textContent!;
    expect(exact.length).toBeGreaterThan(0);
    expect(run.textContent).not.toContain(exact);
  });
});

it("gives two otherwise identical pending proposals distinct accessible names", async () => {
  const document = loadFixture();
  installFakeAi(() => ({ proposal_id: "p", summary: "", operations: greenFrameOperations(document, "n-1") }));
  const project = {
    opened: {},
    commands: new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") }),
    session: { getNamedPoints: () => [], markDirty: () => {}, save: async () => ({ ok: true }) },
  } as unknown as LocalProject;
  render(<LocalProjectContext.Provider value={project}><Review /></LocalProjectContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
  await screen.findByTestId("ai-proposal");
  expect(screen.getByTestId("ai-status")).toHaveTextContent("Propozycja 1 gotowa");
  fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
  const second = await screen.findByRole("button", { name: /^Propozycja 2 ·/ });
  const first = screen.getByRole("button", { name: /^Propozycja 1 ·/ });
  expect(second).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(first);
  expect(screen.getByTestId("ai-proposal")).toHaveTextContent("Propozycja 1 ·");
  expect(screen.getByTestId("pending-proposals")).not.toHaveTextContent("prop-");
});

describe("what the person takes away from the model in Review", () => {
  it("a frame unchecked in the list is not offered and not sent; with none left nothing can be sent", async () => {
    const document = loadFixture();
    const page = document.manifest.pages[0]!;
    const second = structuredClone(page.nodes[0]!);
    Object.assign(second, { id: { value: "n-2" }, name: "Second frame", children: [] });
    page.nodes.push(second);
    page.ordered_root_ids.push(second.id);
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "", operations: greenFrameOperations(document, "n-2") }));
    const project = {
      opened: {},
      commands: new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") }),
      session: { getNamedPoints: () => [], markDirty: () => {}, save: async () => ({ ok: true }) },
    } as unknown as LocalProject;
    render(
      <LocalProjectContext.Provider value={project}>
        <Review />
      </LocalProjectContext.Provider>,
    );
    const seen = screen.getByTestId("context-preview").querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    const frames = screen.getByLabelText("Ramka") as HTMLSelectElement;
    expect([...frames.options].map((option) => option.value)).toEqual(["n-1", "n-2"]);
    fireEvent.click(seen[0]!);
    expect([...frames.options].map((option) => option.value)).toEqual(["n-2"]);
    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    await screen.findByTestId("ai-proposal");
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]!.prompt).toContain('"selected_frames":["n-2"]');
    expect(provider.calls[0]!.prompt).not.toContain('"n-1"');
    fireEvent.click(seen[1]!);
    expect(screen.getByRole("button", { name: "Zaproponuj zmianę" })).toBeDisabled();
    expect(screen.getByTestId("ai-no-frame").textContent).toContain("Co zobaczy model AI");
  });
});

describe("C3-06 Review UI — scoped AI proposal approve/reject/undo", () => {
  it("proposes without mutation, approves once, persists, undoes; same edit shape as client", async () => {
    const base = loadFixture();
    const store = new DocumentStore({
      document: structuredClone(base),
      defaultActor: createOwnerActor("owner-1"),
    });
    const persisted: Document[] = [];
    const session = {
      getNamedPoints: () => [],
      markDirty: (doc: Document) => {
        persisted.push(structuredClone(doc));
      },
      save: async () => ({ ok: true }),
    } as unknown as LocalProject["session"];
    const project: LocalProject = {
      opened: {} as LocalProject["opened"],
      commands: store,
      session,
    };

    // D02: the proposal now comes from a (fake) provider through the real pipeline instead of a
    // hardcoded SetStyle. The fake returns the same green SetStyle this test used to assert.
    const provider = installFakeAi((input) => ({
      proposal_id: "fake-1",
      summary: "Zielona ramka",
      operations: greenFrameOperations(base, "n-1"),
    }));

    render(
      <LocalProjectContext.Provider value={project}>
        <Review />
      </LocalProjectContext.Provider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    const proposalEl = await screen.findByTestId("ai-proposal");
    expect(proposalEl.getAttribute("data-proposal-status")).toBe("draft");
    expect(store.getRevision()).toBe(1);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toEqual({ kind: "none" });
    expect(screen.getByTestId("ai-diff").textContent).toContain("n-1");
    expect(screen.getByTestId("ai-run").textContent).toMatch(/koszt: nieznany/);
    // The brief text and compact document context reach the provider (the mock ignored the brief).
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]!.prompt).toContain("Zmień kolor ramki na zielony");
    expect(provider.calls[0]!.prompt).toContain('"selected_frames":["n-1"]');
    expect(provider.calls[0]!.context.revision).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź" }));
    await waitFor(() => expect(store.getRevision()).toBe(2));
    const approvedDoc = store.getDocument();
    expect(approvedDoc.manifest.pages[0]!.nodes[0]!.paint).toEqual({
      kind: "solid",
      r: 16,
      g: 185,
      b: 129,
      a: 255,
    });
    expect(persisted.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId("ai-status").textContent).toContain("wersji 2");
    expect(
      screen.getByRole("button", { name: "Zatwierdź" }).hasAttribute("disabled"),
    ).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
    await waitFor(() => expect(store.getRevision()).toBe(3));
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toEqual({ kind: "none" });
    expect(screen.getByTestId("ai-status").textContent).toContain("Nowa wersja 3");

    // Reject path: new proposal rejected with document unchanged.
    fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
    // The previous (undone) proposal is still shown; wait for the provider's new one.
    await waitFor(() => expect(screen.getByTestId("ai-status").textContent).toContain("gotowa"));
    expect(screen.getByTestId("ai-proposal").getAttribute("data-proposal-status")).toBe("draft");
    fireEvent.click(screen.getByRole("button", { name: "Odrzuć" }));
    await waitFor(() =>
      expect(screen.getByTestId("ai-status").textContent).toContain("Dokument bez zmian"),
    );
    expect(store.getRevision()).toBe(3);

    const contentSha256 = crypto
      .createHash("sha256")
      .update(
        canonicalJson({
          pages: approvedDoc.manifest.pages,
          tokens: approvedDoc.tokens,
          components: approvedDoc.components,
        }),
      )
      .digest("hex");
    fs.mkdirSync(evidenceDir, { recursive: true });
    fs.writeFileSync(
      path.join(evidenceDir, "ui-edit.json"),
      `${JSON.stringify(
        {
          schema: "layouthero-c3-06-ui-edit-v1",
          path: "Review UI -> Zaproponuj zmianę -> Zatwierdź -> Cofnij",
          baseRevision: 1,
          approvedRevision: 2,
          undoneRevision: 3,
          operation: "SetStyle n-1 solid(16,185,129,255)",
          approvedContentSha256: contentSha256,
          rejectedWithoutMutation: true,
          persistedDocumentCalls: persisted.length,
          runRecord: {
            elapsedMs: Number((screen.getByTestId("ai-run").textContent?.match(/czas: (\d+) ms/)?.[1]) ?? 0),
            cost: "unknown",
          },
        },
        null,
        2,
      )}\n`,
    );
  });
});
