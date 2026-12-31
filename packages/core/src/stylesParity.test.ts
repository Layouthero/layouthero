// V5-F05 (0.3.2): both cores read, refuse, show and change saved styles the same way; see `styles_parity.rs`.
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, toJson, validate, withBoundValues, resolveInstance, type ArtworkTheme, type Document, type Operation } from "./index";
import { addedFeaturesOf } from "./addedFeatures";

interface Step {
  operations: unknown[];
  refused?: string;
  after?: unknown;
}
const path = new URL("./__fixtures__/styles-parity.json", import.meta.url);
const file = JSON.parse(readFileSync(path, "utf8")) as {
  document: Record<string, unknown>;
  refused: { why: string; said: string; set: [(string | number)[], unknown][] }[];
  accepted: { why: string; set: [(string | number)[], unknown][] }[];
  looks: { theme: ArtworkTheme; layers: unknown }[];
  steps: Step[];
  instances: { component: unknown; style: unknown; nodes: { id: string }[]; fills: Record<string, number[]> };
  detached: { why: string; style: { id: string }; components: unknown[]; nodes: { id: string }[]; after?: unknown }[];
};

const read = (raw: unknown): Document => {
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
};

/** The fixture writes ids as texts, as a project file does; the ids of styles and layers are ids, of items texts. */
function operationsOf(listed: unknown[]): Operation[] {
  return (listed as Record<string, unknown>[]).map((raw) => {
    const operation = { ...raw };
    if (operation.id !== undefined) operation.id = parseId(operation.id as string);
    if (operation.style !== undefined) operation.style = { ...(operation.style as object), id: parseId((operation.style as { id: string }).id) };
    return operation as unknown as Operation;
  });
}

type Written = { styles?: unknown; manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
const layersOf = (document: Document) => {
  const written = JSON.parse(toJson(document)) as Written;
  return Object.fromEntries(written.manifest.pages[0]!.nodes.map((node) => [node.id as string, [node.paint, node.surface ?? null, node.fill_color_opacity ?? null, node.style ?? null, node.effect_style ?? null, node.token_bindings ?? null]]));
};
const seen = (document: Document) => ({ styles: (JSON.parse(toJson(document)) as Written).styles ?? null, layers: layersOf(document) });

function changed(set: [(string | number)[], unknown][]): unknown {
  const out = structuredClone(file.document) as Record<string, unknown>;
  for (const [keys, value] of set) {
    let at = out as Record<string | number, unknown>;
    for (const key of keys.slice(0, -1)) at = (at[key] ??= {}) as Record<string | number, unknown>;
    at[keys.at(-1)!] = value;
  }
  return out;
}

describe("the styles of the fixture", () => {
  it("are read and written back", () => {
    const document = read(file.document);
    expect(validate(document).ok).toBe(true);
    expect(read(JSON.parse(toJson(document))).styles).toEqual(document.styles);
  });

  it("are refused as the fixture says", () => {
    for (const entry of file.refused) {
      const parsed = parseDocumentJson(JSON.stringify(changed(entry.set)));
      const held = parsed.ok ? validate(parsed.value) : parsed;
      expect(held.ok ? "accepted" : held.error.message.toLowerCase(), entry.why).toContain(entry.said);
    }
  });

  it("accepts what the fixture says, writing it back without the null", () => {
    for (const entry of file.accepted) {
      const document = read(changed(entry.set));
      expect(validate(document).ok, entry.why).toBe(true);
      const written = JSON.parse(toJson(document)) as { styles?: { corners?: unknown }[] };
      expect(written.styles?.some((style) => style.corners !== undefined), entry.why).toBe(false);
      expect(addedFeaturesOf(written), entry.why).not.toContain("styles.corners.1");
      expect(read(written).styles).toEqual(document.styles);
    }
  });

  it("give layers the looks the fixture says", () => {
    const document = read(file.document);
    const looks = (theme: ArtworkTheme) => layersOf(withBoundValues({ ...document, manifest: { ...document.manifest, artwork_theme: theme } }));
    if (process.env.WRITE_PARITY) file.looks = (["light", "dark"] as const).map((theme) => ({ theme, layers: looks(theme) }));
    expect(file.looks).toHaveLength(2);
    for (const entry of file.looks) expect(looks(entry.theme), entry.theme).toEqual(entry.layers);
    if (process.env.WRITE_PARITY) writeFileSync(path, `${JSON.stringify(file, null, 1)}\n`);
  });

  it("show the style of the component, and the one put on the instance over it", () => {
    const { component, style, nodes, fills } = file.instances;
    const raw = structuredClone(file.document) as { components: unknown[]; styles: unknown[]; manifest: { pages: { nodes: unknown[]; ordered_root_ids: string[] }[] } };
    raw.components.push(component);
    raw.styles.push(style);
    const page = raw.manifest.pages[0]!;
    page.nodes.push(...nodes);
    page.ordered_root_ids.push(...nodes.map((node) => node.id));
    const document = read(raw);
    for (const node of document.manifest.pages[0]!.nodes.filter((item) => item.kind === "instance")) {
      const paint = resolveInstance(document, node, "light").resolved_nodes[0]!.node.surface!.fills![0]!.paint;
      const color = paint.kind === "solid" ? [paint.color.r, paint.color.g, paint.color.b] : [];
      expect(color, node.id.value).toEqual(fills[node.id.value]);
    }
  });

  it("leave instances their look when the style they chose is deleted", () => {
    for (const entry of file.detached) {
      const raw = structuredClone(file.document) as { components: unknown[]; styles: unknown[]; manifest: { pages: { nodes: unknown[]; ordered_root_ids: string[] }[] } };
      raw.components.push(...entry.components);
      raw.styles.push(entry.style);
      const page = raw.manifest.pages[0]!;
      page.nodes.push(...entry.nodes);
      page.ordered_root_ids.push(...entry.nodes.map((node) => node.id));
      const store = new DocumentStore({ document: read(raw) });
      const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteStyle", id: parseId(entry.style.id), detach: true }] });
      expect(applied.ok ? "" : applied.error.message, entry.why).toBe("");
      const after = JSON.parse(toJson(store.getDocument())) as { components: { id: string; overrides_whitelist: string[] }[]; manifest: { pages: { nodes: { id: string; overrides: unknown }[] }[] } };
      const names = new Set(entry.nodes.map((node) => node.id));
      const got = {
        lets: Object.fromEntries(after.components.filter((item) => (entry.components as { id: string }[]).some((given) => given.id === item.id)).map((item) => [item.id, item.overrides_whitelist])),
        overrides: Object.fromEntries(after.manifest.pages[0]!.nodes.filter((item) => names.has(item.id)).map((item) => [item.id, item.overrides])),
      };
      if (process.env.WRITE_PARITY) entry.after = got;
      expect(got, entry.why).toEqual(entry.after);
    }
    if (process.env.WRITE_PARITY) writeFileSync(path, `${JSON.stringify(file, null, 1)}\n`);
  });

  it("answer the commands as the fixture says", () => {
    const store = new DocumentStore({ document: read(file.document) });
    for (const [index, step] of file.steps.entries()) {
      const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: operationsOf(step.operations) });
      const at = `step ${index}: ${JSON.stringify(step.operations)}`;
      if (step.refused) {
        expect(applied.ok ? "applied" : applied.error.code, at).toBe(step.refused);
        continue;
      }
      expect(applied.ok ? "" : applied.error.message, at).toBe("");
      if (process.env.WRITE_PARITY) step.after = seen(store.getDocument());
      expect(seen(store.getDocument()), at).toEqual(step.after);
    }
    if (process.env.WRITE_PARITY) writeFileSync(path, `${JSON.stringify(file, null, 1)}\n`);
  });
});
