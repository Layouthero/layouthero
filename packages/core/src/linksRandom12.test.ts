import { describe, expect, it } from "vitest";
import {
  DocumentStore, linkProblems, parseId, planClipboardPaste, serializeClipboard, validateStrict, toJson,
  type Document, type Node, type Operation,
} from "./index";

/** mulberry32: the same sequence in the Rust proof. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const node = (id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});

function base(): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-random"), project_id: parseId("proj-random"), title: "Random",
      created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z",
      pages: [
        { id: parseId("page-1"), name: "Page 1", nodes: [
          node("root", "frame", null, { children: [parseId("heading"), parseId("body"), parseId("menu")] }),
          node("heading", "text", "root", { paint: { kind: "solid", r: 24, g: 27, b: 42, a: 255 }, text: { characters: "Welcome", font_id: "inter-regular-4.0", font_size: 28 } }),
          node("body", "text", "root", { paint: { kind: "solid", r: 24, g: 27, b: 42, a: 255 }, text: { characters: "Read the docs", font_id: "inter-regular-4.0", font_size: 16 } }),
          node("menu", "frame", "root", {}),
        ], ordered_root_ids: [parseId("root")] },
        { id: parseId("page-2"), name: "Page 2", nodes: [], ordered_root_ids: [] },
      ],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
}

const stripped = (json: string): string => {
  const parsed = JSON.parse(json) as { manifest: Record<string, unknown> };
  delete parsed.manifest.revision;
  delete parsed.manifest.updated_at;
  return JSON.stringify(parsed);
};

const TARGETS = ["page:page-1", "page:page-2", "node:heading", "node:menu", "https://example.com"];

/** Another project, whose links name pages and layers this one mostly does not have. */
function foreign(): Document {
  const out = base();
  out.manifest.document_id = parseId("doc-other");
  out.manifest.project_id = parseId("proj-other");
  const nodes = out.manifest.pages[0]!.nodes;
  nodes.find((n) => n.id.value === "menu")!.link = { to: "page:elsewhere" };
  nodes.find((n) => n.id.value === "body")!.text!.runs = [{ start: 0, end: 4, link: "node:elsewhere" }, { start: 5, end: 8, link: "https://example.com" }];
  return out;
}

const KINDS = [
  "format link", "format unlink", "layer link", "paste", "duplicate with its link", "paste foreign", "new page with a paste",
  "component", "instance", "override", "override off", "publish", "delete page", "delete layer", "fix", "rename", "move",
] as const;
type Kind = (typeof KINDS)[number];

describe("random proof with paste, duplicate, publish and overrides", () => {
  it("200 documents, 40 commands, every kind applies and undo gives the same bytes", () => {
    const applied = new Map<Kind, number>(KINDS.map((kind) => [kind, 0]));
    const refused = new Map<Kind, number>(KINDS.map((kind) => [kind, 0]));
    let brokenCopies = 0;
    let digest = 0 >>> 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const rand = rng(seed);
      const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
      const store = new DocumentStore({ document: base() });
      let made = 0;
      const newId = () => parseId(`copy-${seed}-${made += 1}`);
      let componentId: string | null = null;
      for (let i = 0; i < 40; i += 1) {
        const document = store.getDocument();
        const [first] = document.manifest.pages;
        const layers = document.manifest.pages.flatMap((page) => page.nodes.map((item) => ({ page: page.id, node: item })));
        const texts = layers.filter((layer) => layer.node.kind === "text");
        const instances = layers.filter((layer) => layer.node.kind === "instance");
        const others = layers.filter((layer) => layer.node.parent_id !== null);
        const target = pick(TARGETS);
        /** A real paste of `ids` of `from` onto `pageId`, as the editor plans it. */
        const paste = (from: Document, fromPage: string, ids: string[], pageId: string): Operation[] => {
          const planned = planClipboardPaste({ document, pageId, payload: serializeClipboard(from, fromPage, ids), idFactory: newId });
          if (!planned.ok) throw new Error(`seed ${seed}: ${planned.code} ${planned.message}`);
          return planned.operations;
        };
        const kind: Kind | "undo" | "redo" = pick([...KINDS, "paste", "fix", "undo", "redo"] as const);
        let operations: Operation[] = [];
        if (kind === "undo") {
          store.undo();
          expect(validateStrict(store.getDocument()).ok, `seed ${seed} undo`).toBe(true);
          continue;
        } else if (kind === "redo") {
          store.redo();
          continue;
        } else if (kind === "format link" && texts.length > 0) {
          const node = pick(texts).node;
          operations = [{ kind: "FormatText", id: node.id, start: 0, end: 3, format: { link: target, ...(target.startsWith("https") ? { link_new_tab: true } : {}) } }];
        } else if (kind === "format unlink" && texts.length > 0) {
          operations = [{ kind: "FormatText", id: pick(texts).node.id, start: 0, end: 3, format: { link: null } }];
        } else if (kind === "layer link" && others.length > 0) {
          operations = [{ kind: "UpdateNode", id: pick(others).node.id, patch: { link: { to: target } } }];
        } else if (kind === "paste" && others.length > 0) {
          const layer = pick(others);
          operations = paste(document, layer.page.value, [layer.node.id.value], layer.page.value);
        } else if (kind === "duplicate with its link" && others.length > 0) {
          const linked = others.filter((layer) => linkProblems(document).some((problem) => problem.kind === "broken" && problem.node_id === layer.node.id.value));
          const layer = pick(linked.length > 0 ? linked : others);
          operations = paste(document, layer.page.value, [layer.node.id.value], first!.id.value);
        } else if (kind === "paste foreign") {
          operations = paste(foreign(), "page-1", [pick(["menu", "body", "root"])], first!.id.value);
        } else if (kind === "new page with a paste" && first!.ordered_root_ids.length > 0) {
          const pageId = `page-new-${seed}-${i}`;
          const planned = planClipboardPaste({
            document: { ...document, manifest: { ...document.manifest, pages: [...document.manifest.pages, { id: parseId(pageId), name: pageId, nodes: [], ordered_root_ids: [] }] } },
            pageId,
            payload: serializeClipboard(document, first!.id.value, [first!.ordered_root_ids[0]!.value]),
            idFactory: newId,
          });
          if (!planned.ok) throw new Error(`seed ${seed}: ${planned.code} ${planned.message}`);
          operations = [{ kind: "CreatePage", id: parseId(pageId), name: pageId }, ...planned.operations];
        } else if (kind === "component") {
          const id = `comp-${seed}-${i}`;
          componentId = id;
          operations = [{ kind: "CreateComponent", component: { id: parseId(id), name: id, root_node_id: parseId(`${id}-root`), nodes: [node(`${id}-root`, "rect", null, { link: { to: rand() < 0.5 ? "page:page-1" : "page:page-2" } })], overrides_whitelist: ["link"] } }];
        } else if (kind === "instance" && componentId) {
          operations = [{ kind: "CreateInstance", id: parseId(`inst-${seed}-${i}`), component_id: parseId(componentId), page_id: first!.id, geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } }];
        } else if (kind === "override" && instances.length > 0) {
          operations = [{ kind: "SetOverride", instance_id: pick(instances).node.id, key: "link", value: { to: target.startsWith("node:") ? "page:page-1" : target } }];
        } else if (kind === "override off" && instances.length > 0) {
          operations = [{ kind: "SetOverride", instance_id: pick(instances).node.id, key: "link", value: null }];
        } else if (kind === "publish") {
          operations = [{ kind: "PublishLibraryRelease", version: `1.${seed}.${i}` }];
        } else if (kind === "delete page" && document.manifest.pages.length > 1) {
          operations = [{ kind: "DeletePage", id: document.manifest.pages[document.manifest.pages.length - 1]!.id, replacement_page: { id: parseId(`page-repl-${seed}-${i}`), name: "Replacement" } }];
        } else if (kind === "delete layer" && others.length > 0) {
          operations = [{ kind: "DeleteNode", id: pick(others).node.id }];
        } else if (kind === "fix") {
          const fixes = linkProblems(document).flatMap((problem) => (problem.fix ? [problem.fix] : []));
          if (fixes.length > 0) operations = [pick(fixes)];
        } else if (kind === "rename" && others.length > 0) {
          operations = [{ kind: "UpdateNode", id: pick(others).node.id, patch: { name: `renamed-${seed}-${i}` } }];
        } else if (kind === "move" && others.length > 1) {
          const frames = layers.filter((layer) => layer.node.kind === "frame");
          if (frames.length > 0) operations = [{ kind: "MoveNode", id: pick(others).node.id, parent_id: pick(frames).node.id }];
        }
        if (operations.length === 0) continue;
        const before = stripped(toJson(document));
        const broken = linkProblems(document).filter((problem) => problem.kind === "broken").length;
        const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
        const counts = result.ok ? applied : refused;
        counts.set(kind, counts.get(kind)! + 1);
        // A copy of what is there, and taking a link away, are never refused.
        if (!result.ok && (kind === "paste" || kind === "duplicate with its link" || kind === "paste foreign" || kind === "new page with a paste" || kind === "fix")) {
          throw new Error(`seed ${seed}/${i} ${kind}: ${result.error.message}`);
        }
        if (result.ok) {
          if (kind === "duplicate with its link" && linkProblems(store.getDocument()).filter((problem) => problem.kind === "broken").length > broken) brokenCopies += 1;
          expect(validateStrict(store.getDocument()).ok, `seed ${seed} ${kind}`).toBe(true);
          expect(store.undo().ok, `seed ${seed} undo after ${kind}`).toBe(true);
          expect(stripped(toJson(store.getDocument())), `seed ${seed} undo bytes`).toBe(before);
          expect(store.redo().ok, `seed ${seed} redo`).toBe(true);
        }
      }
      expect(validateStrict(store.getDocument()).ok, `seed ${seed} final`).toBe(true);
      for (const code of stripped(toJson(store.getDocument()))) digest = (Math.imul(digest, 31) + code.charCodeAt(0)) >>> 0;
    }
    console.log(KINDS.map((kind) => `${kind}: ${applied.get(kind)} applied, ${refused.get(kind)} refused`).join("\n"), `\nbroken links copied: ${brokenCopies}`);
    for (const kind of KINDS) expect(applied.get(kind), `${kind} is never applied`).toBeGreaterThan(0);
    expect(brokenCopies).toBeGreaterThan(0);
    expect(digest).toBe(175477925);
  }, 120_000);
});
