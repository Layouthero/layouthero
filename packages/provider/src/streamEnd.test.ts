// M3-01.01: fragments, broken JSON and cancellation - one ending per request, no partial result.
import { describe, expect, it, vi } from "vitest";
import { createCancelToken } from "./cancel";
import { ProviderErrorCode } from "./errors";
import { connectOpenAiChat } from "./openaiChat";
import { MockProvider, createDefaultMockConfig } from "./mock";
import type { ProviderProposeInput, StreamEvent } from "./types";

const INPUT: ProviderProposeInput = { prompt: "make it blue", context: { revision: 1, actor_id: "a", document_id: "d", project_id: "p" } };
const ENDINGS = ["done", "error", "cancelled"];

function recorder() {
  const events: StreamEvent[] = [];
  return {
    events,
    onEvent: (event: StreamEvent) => void events.push(event),
    endings: () => events.filter((event) => ENDINGS.includes(event.type)).map((event) => event.type),
  };
}

describe("mock stream", () => {
  it("delivers fragments that add up to the answer, then one done", async () => {
    const log = recorder();
    const out = await new MockProvider(createDefaultMockConfig()).streamPropose(INPUT, log.onEvent);
    const chunks = log.events.filter((event) => event.type === "chunk").map((event) => event.payload);
    expect(chunks.length).toBeGreaterThan(1);
    expect(JSON.parse(chunks.join(""))).toEqual({ operations: out.operations });
    expect(log.endings()).toEqual(["done"]);
    expect(log.events.at(-1)!.type).toBe("done");
  });

  it("broken JSON ends once with an error and yields no proposal to apply", async () => {
    const log = recorder();
    const mock = new MockProvider(createDefaultMockConfig(), undefined, "truncated_json");
    await expect(mock.streamPropose(INPUT, log.onEvent)).rejects.toMatchObject({
      code: ProviderErrorCode.SCHEMA_VALIDATION_ERROR,
    });
    expect(log.events.some((event) => event.type === "chunk")).toBe(true);
    expect(log.events.some((event) => event.type === "tool_result")).toBe(false);
    expect(log.endings()).toEqual(["error"]);
  });

  it("cancellation between fragments ends once with cancelled", async () => {
    const log = recorder();
    const signal = createCancelToken();
    const run = new MockProvider(createDefaultMockConfig()).streamPropose(
      INPUT,
      (event) => {
        log.onEvent(event);
        if (event.type === "chunk") signal.cancel();
      },
      signal,
    );
    await expect(run).rejects.toMatchObject({ code: ProviderErrorCode.REQUEST_CANCELLED });
    expect(log.endings()).toEqual(["cancelled"]);
    expect(log.events.some((event) => event.type === "tool_result")).toBe(false);
  });
});

describe("OpenAI-compatible stream", () => {
  async function provider(answer: () => Promise<Response>) {
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/v1/models") ? new Response(JSON.stringify({ data: [{ id: "m" }] })) : answer(),
    );
    return (
      await connectOpenAiChat(
        { id: "p", name: "P", endpoint: "http://127.0.0.1:11434", model: "m", allowed_addresses: ["127.0.0.1:11434"] },
        { systemPrompt: "s" },
      )
    ).provider;
  }

  it("a truncated answer ends once with an error", async () => {
    const local = await provider(async () => new Response('{"choices":[{"message":{"content":"{\\"operat'));
    const log = recorder();
    await expect(local.streamPropose(INPUT, log.onEvent)).rejects.toMatchObject({
      code: ProviderErrorCode.SCHEMA_VALIDATION_ERROR,
    });
    expect(log.endings()).toEqual(["error"]);
    vi.unstubAllGlobals();
  });

  it("a cancelled request ends once with cancelled", async () => {
    const local = await provider(() => new Promise<Response>(() => undefined));
    const log = recorder();
    const signal = createCancelToken();
    signal.cancel();
    await expect(local.streamPropose(INPUT, log.onEvent, signal)).rejects.toMatchObject({
      code: ProviderErrorCode.REQUEST_CANCELLED,
    });
    expect(log.endings()).toEqual(["cancelled"]);
    vi.unstubAllGlobals();
  });
});
