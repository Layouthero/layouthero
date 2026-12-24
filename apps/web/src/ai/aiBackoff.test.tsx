// 429/503 wait in the AI request UI: announced politely, counts down, cancellable, and a rate-limit
// message once retries are used up. Real pipeline and provider over a stub fetch; fake timers.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { saveAiProfile } from "./aiProfiles.ts";
import { TEST_PROFILE, resetFakeAi } from "./aiTest.fixture.ts";

const doc: Document = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-b"), project_id: parseId("proj-b"), title: "B",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{ id: parseId("page-1"), name: "P", nodes: [], ordered_root_ids: [] }],
  },
  tokens: [],
  components: [],
};

/** Which request is limited, and what it sends as Retry-After. */
let limit: { path: string; status: number; retryAfter?: string };
let limitedCalls = 0;

beforeEach(() => {
  vi.useFakeTimers();
  limitedCalls = 0;
  window.localStorage.clear();
  saveAiProfile({ ...TEST_PROFILE, api: "openai-chat" });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith(limit.path)) {
      limitedCalls += 1;
      return new Response("", { status: limit.status, headers: limit.retryAfter ? { "retry-after": limit.retryAfter } : {} });
    }
    return new Response('{"data":[{"id":"fake-model"}]}', { status: 200 });
  }));
});
afterEach(() => {
  cleanup();
  resetFakeAi();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function ask() {
  render(
    <MemoryRouter>
      <AiAssistDock document={doc} selection={[]} canEdit onClose={() => undefined} />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText("Polecenie dla asystenta"), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: "Uruchom asystenta" }));
  await vi.waitFor(async () => {
    await advance(0);
    expect(screen.getByTestId("ai-backoff")).toBeInTheDocument();
  });
}

describe.each([
  ["the model request", "/v1/chat/completions"],
  ["the connection probe", "/v1/models"],
])("backoff on %s", (_name, path) => {
  it("shows the remaining wait in a polite region, and cancel ends it", async () => {
    limit = { path, status: 429, retryAfter: "10" };
    await ask();
    const region = screen.getByTestId("ai-dock-running");
    expect(region).toHaveAttribute("role", "status");
    const visible = screen.getByTestId("ai-backoff");
    expect(visible).toHaveTextContent("Ponowna próba 1 z 3 za 10 s");
    // The countdown is not re-announced: only the sentence with the whole wait is exposed.
    expect(visible).toHaveAttribute("aria-hidden", "true");
    await advance(3000);
    expect(visible).toHaveTextContent("za 7 s");
    expect(region.querySelector(".lh-sr-only")).toHaveTextContent("za 10 s");

    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    await advance(0);
    expect(screen.getByTestId("ai-dock-error")).toHaveAttribute("data-failure", "cancelled");
    expect(screen.queryByTestId("ai-backoff")).toBeNull();
    await advance(60_000);
    expect(limitedCalls).toBe(1);
  });

  it("says the server is rate limiting once the retries are used up", async () => {
    limit = { path, status: 503 };
    await ask();
    await advance(7000);
    await vi.waitFor(async () => {
      await advance(0);
      expect(screen.getByTestId("ai-dock-error")).toHaveAttribute("data-failure", "rate_limited");
    });
    expect(screen.getByTestId("ai-dock-error")).toHaveTextContent("nadal ogranicza liczbę zapytań");
    expect(limitedCalls).toBe(4);
  });
});
