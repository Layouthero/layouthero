// Every tool of the server for agents, over a project whose secret is reached by one way at a time. A new tool has to
// get its questions in `privateTrap.test.util.ts`, or the last test fails.
import { afterAll, describe, expect, it, vi } from "vitest";
import { validateStrict } from "@layouthero/core";
import { TRAP_PLACES, TRAP_WAYS, privateTrap } from "../../core/src/privateTrap.fixture";
import { QUESTIONS, ask, cases, clean, leaks, serve } from "./privateTrap.test.util";

// The computers of the checks on GitHub are several times slower.
vi.setConfig({ testTimeout: 20_000 });
afterAll(clean);

describe("a secret reached by one way", () => {
  it.each(Object.keys(TRAP_WAYS))("is a valid project: %s", (way) => {
    for (const place of TRAP_PLACES) {
      const result = validateStrict(privateTrap(way, place));
      expect(result.ok ? null : result.error.message, place).toBeNull();
    }
  });

  it.each(cases(TRAP_PLACES))("is told by no tool: %s, %s", async (way, place) => {
    expect(await leaks(way, place, false)).toEqual([]);
  });
});

it("asks each tool something it can answer", async () => {
  const served = await serve(privateTrap("a private part", "private"));
  const refused: string[] = [];
  for (const [name, questions] of Object.entries(QUESTIONS)) {
    const answers = await Promise.all(questions.map((args) => ask(served, "tools/call", { name, arguments: args })));
    if (answers.every((answer) => JSON.parse(answer).error)) refused.push(`${name}: ${JSON.parse(answers[0]!).error.message}`);
  }
  // Nothing was proposed under that id, and nothing was applied.
  expect(refused.map((line) => line.split(":")[0])).toEqual(["apply", "reject", "undo"]);
});

it("asks every tool the server offers", async () => {
  const served = await serve(privateTrap("a variable", "private"));
  const offered = JSON.parse(await ask(served, "tools/list")).result.tools.map((tool: { name: string }) => tool.name).sort();
  expect(Object.keys(QUESTIONS).sort()).toEqual(offered);
});
