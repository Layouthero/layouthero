// V5-F06 (0.3.8): `UpdateComponentSet` carries `states`. Both cores read `state-cases.json`;
// see `benchmarks/native/commands/tests/state_cases.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, type Operation } from "./index";

interface Case {
  name: string;
  operations: Array<Record<string, unknown>>;
  then?: Array<Record<string, unknown>>;
  refused?: string;
  expect_axes?: { set: string; axes: unknown[] };
  undo?: boolean;
}

const file = JSON.parse(
  readFileSync(new URL("./__fixtures__/state-cases.json", import.meta.url), "utf8"),
) as { document: unknown; cases: Case[] };

/** The fixture writes ids as texts, as a project file does. */
function withIds(operation: Record<string, unknown>): Operation {
  const patch = operation.patch as Record<string, unknown> | undefined;
  const members = patch?.members as Array<Record<string, unknown>> | undefined;
  return {
    ...operation,
    id: parseId(operation.id as string),
    ...(patch
      ? {
          patch: {
            ...patch,
            ...(members
              ? { members: members.map((member) => ({ ...member, component_id: parseId(member.component_id as string) })) }
              : {}),
          },
        }
      : {}),
  } as unknown as Operation;
}

describe("the shared state cases", () => {
  it.each(file.cases)("$name", (step) => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const initial = parsed.value.component_sets!.find((set) => set.id.value === (step.expect_axes?.set ?? "buttons"))!.axes;
    const store = new DocumentStore({ document: parsed.value });
    const apply = (operations: Array<Record<string, unknown>>) =>
      store.applyBatch({ expected_revision: store.getRevision(), operations: operations.map(withIds) });
    const first = apply(step.operations);
    if (step.refused) {
      expect(first.ok).toBe(false);
      if (!first.ok) expect(first.error.message).toContain(step.refused);
      return;
    }
    expect(first.ok).toBe(true);
    if (step.then) {
      const second = apply(step.then);
      if (step.refused) {
        expect(second.ok).toBe(false);
        if (!second.ok) expect(second.error.message).toContain(step.refused);
      } else {
        expect(second.ok).toBe(true);
      }
    }
    if (step.expect_axes) {
      const set = store.getDocument().component_sets!.find((item) => item.id.value === step.expect_axes!.set)!;
      expect(set.axes).toEqual(step.expect_axes.axes);
    }
    if (step.undo) {
      expect(store.undo().ok).toBe(true);
      const set = store.getDocument().component_sets!.find((item) => item.id.value === "buttons")!;
      expect(set.axes).toEqual(initial);
    }
  });
});
