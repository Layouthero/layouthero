// 429/503 backoff: bounded, honours Retry-After, cancellable. Fake timers, stub fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCancelToken } from "./cancel";
import { connectOpenAiChat } from "./openaiChat";
import { RATE_LIMIT_MAX_RETRIES, parseRetryAfter } from "./rateLimit";

const profile = { id: "p", name: "P", endpoint: "http://127.0.0.1:11434", model: "m", allowed_addresses: ["127.0.0.1:11434"] };
const input = { prompt: "x", context: { actor_id: "a", document_id: "d", project_id: "p", revision: 1 } };
const completion = JSON.stringify({
  choices: [{ message: { content: '{"summary":"s","operations":[]}' } }],
  usage: { prompt_tokens: 120, completion_tokens: 30 },
});
const limited = (status: number, retryAfter?: string) =>
  new Response("", { status, headers: retryAfter ? { "retry-after": retryAfter } : {} });

let replies: Response[] = [];
let posts = 0;

async function connect() {
  const { provider } = await connectOpenAiChat(profile, { systemPrompt: "s" });
  return provider;
}

beforeEach(() => {
  vi.useFakeTimers();
  posts = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/v1/models")) return new Response('{"data":[{"id":"m"}]}', { status: 200 });
    posts += 1;
    return replies.shift() ?? new Response(completion, { status: 200 });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("rate limits", () => {
  it("reads Retry-After as seconds or as a date", () => {
    expect(parseRetryAfter("2")).toBe(2000);
    expect(parseRetryAfter("Mon, 21 Dec 2026 10:00:05 GMT", Date.parse("2026-12-21T10:00:00Z"))).toBe(5000);
    expect(parseRetryAfter("-1")).toBeNull();
    expect(parseRetryAfter("soon")).toBeNull();
    expect(parseRetryAfter(null)).toBeNull();
  });

  it("waits what Retry-After asks, then succeeds and passes reported usage on", async () => {
    replies = [limited(429, "5")];
    const pending = (await connect()).propose(input);
    await vi.advanceTimersByTimeAsync(4999);
    expect(posts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toMatchObject({ usage: { input_tokens: 120, output_tokens: 30 } });
    expect(posts).toBe(2);
  });

  it("backs off 1s, 2s, 4s without a header and gives up after the bound", async () => {
    replies = Array.from({ length: 10 }, () => limited(503));
    const pending = (await connect()).propose(input).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(7000);
    await expect(pending).resolves.toMatchObject({ details: { status: 503 } });
    expect(posts).toBe(RATE_LIMIT_MAX_RETRIES + 1);
  });

  it("does not retry when the server asks for longer than the cap", async () => {
    replies = [limited(429, "3600")];
    await expect((await connect()).propose(input)).rejects.toMatchObject({ details: { status: 429 } });
    expect(posts).toBe(1);
  });

  it("cancel during the wait ends at once with no further request", async () => {
    replies = [limited(429, "10")];
    const token = createCancelToken();
    const pending = (await connect()).propose(input, token).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(100);
    token.cancel();
    await expect(pending).resolves.toMatchObject({ code: "REQUEST_CANCELLED" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(posts).toBe(1);
  });

  it("reports each wait and its end, then fails as rate limited", async () => {
    replies = Array.from({ length: 10 }, () => limited(429, "1"));
    const seen: Array<number | null> = [];
    const { provider } = await connectOpenAiChat(profile, { systemPrompt: "s", onBackoff: (wait) => seen.push(wait?.attempt ?? null) });
    const pending = provider.propose(input).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(pending).resolves.toMatchObject({ code: "RATE_LIMITED", retryable: true });
    expect(seen).toEqual([1, null, 2, null, 3, null]);
  });

  it("no usage is invented when the server reports none", async () => {
    replies = [new Response('{"choices":[{"message":{"content":"{\\"operations\\":[]}"}}]}', { status: 200 })];
    await expect((await connect()).propose(input)).resolves.not.toHaveProperty("usage");
  });
});
