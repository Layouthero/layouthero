// The sizes an instance is exported with, against the same cases as the commands (`own-size-cases.json`).
import { describe, expect, it } from "vitest";
import { parseDocumentJson } from "@layouthero/core";
import { expandInstances } from "./expandInstances";
import casesRaw from "../../core/src/__fixtures__/own-size-cases.json?raw";

const file = JSON.parse(casesRaw) as {
  document: unknown;
  seen: Array<{ id: string; size_mode: string[]; width: number; height: number }>;
};

describe("the expanded root of an instance", () => {
  const parsed = parseDocumentJson(JSON.stringify(file.document));
  if (!parsed.ok) throw parsed.error;
  const nodes = expandInstances(parsed.value).document.manifest.pages[0]!.nodes;

  it.each(file.seen)("$id", ({ id, size_mode, width, height }) => {
    const node = nodes.find((item) => item.id.value === id)!;
    expect({ size_mode: node.size_mode, width: node.geometry.width, height: node.geometry.height }).toEqual({ size_mode, width, height });
  });
});
