// With `--include-hidden` an agent sees hidden layers, and still nothing private or confidential.
import { afterAll, expect, it, vi } from "vitest";
import { cases, clean, leaks } from "./privateTrap.test.util";

// The computers of the checks on GitHub are several times slower.
vi.setConfig({ testTimeout: 20_000 });
afterAll(clean);

it.each(cases(["private", "confidential"]).filter(([way]) => way !== "a part an instance hides"))("is told by no tool that sees hidden layers: %s, %s", async (way, place) => {
  expect(await leaks(way, place, true)).toEqual([]);
});
