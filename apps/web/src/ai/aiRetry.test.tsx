// M3-04.03: cancel halfway, the answer arrives late, nothing changes; a retry is a new run of the same command.
import * as React from "react";
import { pl } from "../i18n/pl.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import type { ProviderProposeOutput } from "@layouthero/provider";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { installFakeAi, resetFakeAi } from "./aiTest.fixture.ts";

const doc = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-1")],
      nodes: [{
        id: parseId("frame-1"), kind: "frame", name: "Hero", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
        min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
      }],
    }],
  },
  tokens: [],
  components: [],
});

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  resetFakeAi();
});

describe("cancel, late answer, retry", () => {
  it("drops the late answer and retries the original command as a new run", async () => {
    const answers: ((output: ProviderProposeOutput) => void)[] = [];
    // The fake ignores the cancel token on purpose: its answer arrives after the cancel.
    const provider = installFakeAi(() => new Promise<ProviderProposeOutput>((resolve) => answers.push(resolve)));
    const onCommand = vi.fn();
    render(
      <MemoryRouter>
        <AiAssistDock document={doc()} selection={["frame-1"]} canEdit onCommand={onCommand} onClose={() => {}} />
      </MemoryRouter>,
    );
    const input = screen.getByRole("textbox", { name: pl["ai.dock.brief"] }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Zielona ramka" } });
    fireEvent.click(screen.getByRole("button", { name: /Zaproponuj|Propose|Uruchom|Run/ }));
    await waitFor(() => expect(provider.calls).toHaveLength(1));
    expect(screen.getByTestId("ai-progress").getAttribute("data-stage")).toBe("generating");
    fireEvent.click(screen.getByRole("button", { name: /Anuluj|Cancel/ }));
    await waitFor(() => expect(screen.getByTestId("ai-dock-error").getAttribute("data-failure")).toBe("cancelled"));
    const firstRun = screen.getByTestId("ai-dock-run-id").textContent;

    answers[0]!({
      proposal_id: "late", summary: "late",
      operations: [{ kind: "SetStyle", id: parseId("frame-1"), paint: { kind: "none" } }],
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId("ai-dock-proposal")).toBeNull();
    expect(onCommand).not.toHaveBeenCalled();

    // Editing the field afterwards does not change what "retry" sends.
    fireEvent.change(input, { target: { value: "Coś innego" } });
    fireEvent.click(screen.getByRole("button", { name: /Ponów|Retry/ }));
    await waitFor(() => expect(provider.calls).toHaveLength(2));
    expect(provider.calls[1]!.prompt).toBe(provider.calls[0]!.prompt);
    expect(provider.calls[1]!.prompt).toContain("Zielona ramka");
    fireEvent.click(screen.getByRole("button", { name: /Anuluj|Cancel/ }));
    await waitFor(() => expect(screen.getByTestId("ai-dock-run-id").textContent).not.toBe(firstRun));
  });
});
