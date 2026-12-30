// An answer that arrives while another stage is open is told there at once, although the browser gives the lock of the
// run back a moment after the run has ended.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { AiUnfinishedPointer } from "./AiUnfinishedRuns.tsx";
import { TEST_PROFILE } from "./aiTest.fixture.ts";
import { trackAiRun } from "./aiRuns.ts";

const document: Document = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "2026-12-30T00:00:00.000Z", updated_at: "2026-12-30T00:00:00.000Z", active_branch: null, revision: 1,
    pages: [{ id: parseId("page-1"), name: "P", ordered_root_ids: [], nodes: [] }],
  },
  tokens: [],
  components: [],
};

let held: string[] = [];
beforeEach(() => {
  window.localStorage.clear();
  held = [];
  vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), {
    locks: {
      query: async () => ({ held: held.map((name) => ({ name })), pending: [] }),
      async request(name: string, work: () => Promise<void>) {
        held.push(name);
        await work();
        await new Promise((resolve) => setTimeout(resolve, 20));
        held = held.filter((entry) => entry !== name);
      },
    },
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("a run that has ended is listed once its lock is given back, without another change", async () => {
  const tracker = await trackAiRun({
    taskId: "run-1", profile: TEST_PROFILE, maxTokens: 1000, answerReserve: 100, projectId: "proj", documentId: "doc",
    command: "Make it green", selectionIds: [], revision: 1, inputEstimate: 10, payloadSha256: "0", destination: "127.0.0.1:65500", decisionIds: [],
  }, false);
  render(<AiUnfinishedPointer document={document} />);
  await act(async () => tracker!.requested());
  expect(screen.queryByTestId("ai-unfinished-pointer")).toBeNull();
  await act(async () => tracker!.release());
  expect(await screen.findByTestId("ai-unfinished-pointer")).toBeInTheDocument();
});
