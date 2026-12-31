import { describe, expect, it } from "vitest";
import { CONTAINER_TAGS, DocumentStore, ELEMENT_ROLES, FORMAT_VERSION, TEXT_TAGS, createOwnerActor, parseId, type Document } from "@layouthero/core";
import { OPERATION_COMMAND_LIST, ProposalEngine, validateOperationBatch } from "@layouthero/proposal";
import { AI_PROMPT_OPERATION_KINDS, aiPromptExamples, buildOpenAiSystemPrompt } from "./aiSystemPrompt.ts";

describe("OpenAI-compatible system prompt", () => {
  it("only names operations the validator supports, one typed example each", () => {
    const supported = OPERATION_COMMAND_LIST["1"] as readonly string[];
    for (const kind of AI_PROMPT_OPERATION_KINDS) expect(supported).toContain(kind);
    expect(aiPromptExamples().map((operation) => operation.kind)).toEqual([...AI_PROMPT_OPERATION_KINDS]);
  });

  it("every example in the prompt passes validateOperationBatch", () => {
    const result = validateOperationBatch(
      {
        schema_version: "1",
        document_id: "doc-1",
        commands: aiPromptExamples().map((command, index) => ({ id: `c${index}`, command })),
      },
      { expected_document_id: "doc-1" },
    );
    expect(result.ok).toBe(true);
    const prompt = buildOpenAiSystemPrompt();
    for (const example of aiPromptExamples()) expect(prompt).toContain(JSON.stringify(example));
    expect(prompt).toContain('{"summary"');
    expect(parseId("x").value).toBe("x");
  });

  it("says which tags and roles a layer can take", () => {
    const prompt = buildOpenAiSystemPrompt();
    expect(prompt).toContain("patch.element");
    expect(prompt).toContain("replaces the whole element record");
    for (const word of [...TEXT_TAGS, ...CONTAINER_TAGS, ...ELEMENT_ROLES]) expect(prompt).toMatch(new RegExp(`\\b${word}\\b`));
  });

  it("says what a screen reader can be told, and that the record is replaced whole", () => {
    const prompt = buildOpenAiSystemPrompt();
    expect(prompt).toContain("patch.accessibility");
    expect(prompt).toContain("replaces the whole record, so repeat the keys you keep");
    for (const key of ['"alt"', '"label"', '"decorative"', '"selected"']) expect(prompt).toContain(key);
  });

  it("names the property by which a set follows the width", () => {
    expect(buildOpenAiSystemPrompt()).toContain("width_axis");
  });

  it("every advertised example previews and applies together as one undoable revision", () => {
    const frame = {
      id: parseId("frame-1"), kind: "frame" as const, name: "Frame", parent_id: null, children: [], visible: true, locked: false,
      geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" as const },
      size_mode: ["fixed", "fixed"] as ["fixed", "fixed"], min: [0, 0] as [number, number], max: [10000, 10000] as [number, number],
      paint: { kind: "none" as const }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    };
    const base: Document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
        created_at: "0", updated_at: "0", active_branch: null, revision: 1,
        pages: [{ id: parseId("page-1"), name: "P", nodes: [frame], ordered_root_ids: [parseId("frame-1")] }],
        breakpoints: [{ id: parseId("bp-mobile"), name: "Mobile", min_width: 0, max_width: 600 }],
      },
      tokens: [],
      components: [],
    };
    const store = new DocumentStore({ document: base, defaultActor: createOwnerActor("owner-1") });
    const engine = new ProposalEngine();
    const ops = aiPromptExamples();
    const created = engine.createProposal(base, ops, { intent: "prompt examples" } as never);
    expect(created.ok, JSON.stringify(created.ok ? "" : created.error)).toBe(true);
    if (!created.ok) return;
    expect(engine.applyProposal(store, created.value.id, "owner-1").ok).toBe(true);
    expect(store.getRevision()).toBe(2);
    const bound = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "node-new-1")!;
    expect(bound.token_bindings?.fill?.value).toBe("token-accent");
    expect(bound.placement).toEqual({ x: { kind: "end", offset: 12 }, y: { kind: "start", offset: 12 } });
    expect(bound.grid_span).toEqual({ columns: 2 });
    const overridden = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "frame-1")!;
    expect(overridden.width_overrides).toEqual([{ range_ids: [parseId("bp-mobile")], set: { layout: expect.objectContaining({ gap: 8 }) } }]);
    expect(store.getDocument().manifest.breakpoints!.map((range) => range.id.value)).toEqual(["bp-mobile", "bp-tablet"]);
    expect(engine.undoProposal(store, created.value.id).ok).toBe(true);
    expect(store.getDocument().tokens).toHaveLength(0);
    expect(store.getDocument().manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(["frame-1"]);
  });
});
