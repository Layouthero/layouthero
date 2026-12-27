import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  PINNED_FONT_ID,
  canonicalJson,
  compareLibraryToCode,
  diffLibraryRecords,
  documentInUse,
  libraryRecordsOf,
  parseCodeContracts,
  componentDeprecationReport,
  findLibraryDuplicates,
  fromJson,
  parseId,
  planInstanceMigration,
  resolveInstance,
  resolvePinnedLibrary,
  suggestComponentSelection,
  sha256HexSync,
  toJson,
  type Component,
  type ComponentProperty,
  type Document,
  type Operation,
} from "./index";
import { baseDoc, buttonTemplate, cardTemplate, makeNode } from "./ds-components.fixture";

const EVIDENCE_DIR = process.env.DS_EVIDENCE_DIR;

function writeEvidence(card: string, file: string, content: string): void {
  if (!EVIDENCE_DIR) return;
  const dir = join(EVIDENCE_DIR, card);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), content, "utf8");
}

function rewriteIds(component: Component, prefix: string): Component {
  const idMap = new Map(component.nodes.map((node) => [node.id.value, `${prefix}-${node.id.value}`]));
  return {
    ...component,
    id: { value: prefix },
    root_node_id: { value: idMap.get(component.root_node_id.value)! },
    nodes: component.nodes.map((node) => ({
      ...node,
      id: { value: idMap.get(node.id.value)! },
      parent_id: node.parent_id ? { value: idMap.get(node.parent_id.value)! } : null,
      children: node.children.map((child) => ({ value: idMap.get(child.value)! })),
    })),
    slots: component.slots?.map((slot) => ({
      ...slot,
      node_id: { value: idMap.get(slot.node_id.value)! },
    })),
  };
}

describe("DS10 library duplicates", () => {
  it("hashes the empty string and abc with SHA-256", () => {
    expect(sha256HexSync("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256HexSync("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("groups two identical cards and warns when the property contract differs", () => {
    const left = rewriteIds(cardTemplate(), "card-a");
    left.name = "Card";
    const right = rewriteIds(cardTemplate(), "card-b");
    right.name = "Card Copy";
    const warned = rewriteIds(cardTemplate(), "card-c");
    warned.name = "Card";
    const extra: ComponentProperty = { name: "elevated", type: "boolean", default: false };
    warned.properties = [extra];

    const lookalike = rewriteIds(cardTemplate(), "card-name");
    lookalike.name = "Card 2";
    const title = lookalike.nodes.find((node) => node.text);
    if (title?.text) title.text = { ...title.text, characters: "A different card" };

    const otherName = rewriteIds(cardTemplate(), "card-other");
    otherName.name = "Card kopia";
    const otherTitle = otherName.nodes.find((node) => node.text);
    if (otherTitle?.text) otherTitle.text = { ...otherTitle.text, characters: "Another different card" };

    const document = baseDoc([buttonTemplate(), left, right, warned, lookalike, otherName], []);
    const before = canonicalJson(document);
    const store = new DocumentStore({ document });
    const report = findLibraryDuplicates(store.getDocument());

    expect(canonicalJson(store.getDocument())).toBe(before);
    expect(report.auto_merged).toBe(false);
    expect(report.hits).toHaveLength(1);
    const hit = report.hits[0]!;
    expect(hit.status).toBe("warning");
    expect(hit.warning).toContain("property contracts differ");
    expect(hit.members.map((member) => member.component_id).sort()).toEqual(["card-a", "card-b", "card-c"]);
    const byId = new Map(hit.members.map((member) => [member.component_id, member]));
    expect(byId.get("card-a")!.contract).toBe("match");
    expect(byId.get("card-b")!.contract).toBe("match");
    expect(byId.get("card-a")!.contract_hash).toBe(byId.get("card-b")!.contract_hash);
    expect(byId.get("card-c")!.contract).toBe("differs");
    expect(byId.get("card-c")!.contract_hash).not.toBe(byId.get("card-a")!.contract_hash);

    const rejectedPairs = report.rejected_name_matches.map((pair) =>
      [pair.left_id, pair.right_id].sort().join("+")
    );
    expect(rejectedPairs).toContain("card-name+card-other");
    expect(hit.members.some((member) => member.component_id === "card-name")).toBe(false);
    expect(hit.members.some((member) => member.component_id === "card-other")).toBe(false);
    expect(store.getDocument().components.every((component) => component.group !== "duplicates")).toBe(true);

    writeEvidence("DS10", "hits.json", `${JSON.stringify(report, null, 2)}\n`);
  });

  it("does not group components that only share a similar name", () => {
    const alpha = rewriteIds(cardTemplate(), "alpha");
    alpha.name = "Primary Card";
    const beta = rewriteIds(cardTemplate(), "beta");
    beta.name = "Primary Card Copy";
    const betaTitle = beta.nodes.find((node) => node.kind === "text");
    if (betaTitle?.text) betaTitle.text = { ...betaTitle.text, characters: "Not the same subtree" };
    const document = baseDoc([buttonTemplate(), alpha, beta], []);
    const report = findLibraryDuplicates(document);
    expect(report.hits).toEqual([]);
    expect(report.rejected_name_matches).toEqual([
      {
        left_id: "alpha",
        right_id: "beta",
        normalized_name: "primary card",
        reason: "similar name is not a subtree match",
      },
    ]);
    expect(report.auto_merged).toBe(false);
  });

  it("variants of one set are not duplicates of each other, but a component outside the set still is one", () => {
    const named = (id: string, name: string): Component => ({ ...buttonTemplate(), id: parseId(id), name });
    const other = named("v3", "Button 3");
    other.nodes = other.nodes.map((node) => (node.text ? { ...node, text: { ...node.text, characters: "Another word" } } : node));
    const set = {
      id: parseId("set-button"),
      name: "Button",
      axes: [{ name: "Size", values: ["1", "2", "3"] }],
      members: ["v1", "v2", "v3"].map((id, at) => ({ component_id: parseId(id), values: [String(at + 1)] })),
    };
    const members = [named("v1", "Button 1"), named("v2", "Button 2"), other];
    expect(findLibraryDuplicates({ ...baseDoc(members, []), component_sets: [set] })).toMatchObject({ hits: [], rejected_name_matches: [] });
    const mixed = findLibraryDuplicates({ ...baseDoc([...members, named("copy", "Submit")], []), component_sets: [set] });
    expect(mixed.hits.map((hit) => hit.members.map((member) => member.component_id))).toEqual([["v1", "copy"]]);
    // Without the set they are what they look like: copies.
    expect(findLibraryDuplicates(baseDoc(members, [])).hits).toHaveLength(1);
  });
});

function charactersOf(component: Component | undefined): string {
  return component?.nodes.find((node) => node.text)?.text?.characters ?? "";
}

function releaseCard(text: string): Component {
  return {
    id: parseId("comp-card"),
    name: "Card",
    root_node_id: parseId("rel-root"),
    nodes: [
      makeNode("rel-root", "frame", null, { children: [parseId("rel-title")] }),
      makeNode("rel-title", "text", "rel-root", {
        text: { characters: text, font_size: 16, font_id: PINNED_FONT_ID },
      }),
    ],
    overrides_whitelist: [],
  };
}

describe("a library version and the file", () => {
  it("has the same hash for a component as drawn and as read back from the file", () => {
    const drawn = baseDoc([buttonTemplate()], []);
    for (const node of drawn.components[0]!.nodes) if (node.text == null) delete node.text; // the way a new shape comes from a tool
    const stored = fromJson(toJson(drawn));
    const publish = (document: Document) => {
      const store = new DocumentStore({ document });
      const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "PublishLibraryRelease", version: "v1" }] });
      if (!result.ok) throw new Error(result.error.message);
      return store.getDocument();
    };
    const live = publish(drawn);
    expect(live.library!.releases[0]!.content_hash).toBe(publish(stored).library!.releases[0]!.content_hash);
    // The library did not change since its version, so nothing is listed as changed.
    expect(diffLibraryRecords(live.library!.releases[0]!.manifest.components, libraryRecordsOf(live.components))).toEqual([]);
  });
});

describe("DS11 library versions", () => {
  it("publishes immutable v1 and v2 and a pin reproduces v1", () => {
    const store = new DocumentStore({ document: baseDoc([releaseCard("Version one")], []) });
    const v1 = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "PublishLibraryRelease", version: "v1" }],
    });
    expect(v1.ok).toBe(true);
    const afterV1 = store.getDocument();
    const releaseV1 = afterV1.library?.releases[0];
    expect(releaseV1?.version).toBe("v1");
    expect(releaseV1?.content_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(charactersOf(releaseV1?.components[0])).toBe("Version one");
    expect(releaseV1?.manifest.contract_changes).toEqual([]);

    store.undo();
    expect(store.getDocument().library?.releases ?? []).toEqual([]);
    store.redo();
    expect(store.getDocument().library?.releases[0]?.content_hash).toBe(releaseV1?.content_hash);

    const edited = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateComponent",
          id: parseId("comp-card"),
          patch: {
            overrides_whitelist: ["rel-title.text.characters"],
            node_patches: [
              {
                id: parseId("rel-title"),
                patch: { text: { characters: "Version two", font_size: 16, font_id: PINNED_FONT_ID } },
              },
            ],
          },
        },
      ],
    });
    expect(edited.ok).toBe(true);
    const v2 = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "PublishLibraryRelease", version: "v2" }],
    });
    expect(v2.ok).toBe(true);
    const doc = store.getDocument();
    const storedV1 = doc.library?.releases.find((release) => release.version === "v1");
    const storedV2 = doc.library?.releases.find((release) => release.version === "v2");
    expect(storedV1?.content_hash).toBe(releaseV1?.content_hash);
    expect(storedV2?.content_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(storedV2?.content_hash).not.toBe(storedV1?.content_hash);
    expect(charactersOf(storedV1?.components[0])).toBe("Version one");
    expect(charactersOf(storedV2?.components[0])).toBe("Version two");
    expect(storedV2?.manifest.contract_changes).toEqual([
      {
        component_id: "comp-card",
        change: "changed",
        previous_contract_hash: storedV1?.manifest.components[0]?.contract_hash,
        contract_hash: storedV2?.manifest.components[0]?.contract_hash,
      },
    ]);

    const pin = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "PinLibraryRelease", version: "v1" }],
    });
    expect(pin.ok).toBe(true);
    const pinned = resolvePinnedLibrary(store.getDocument());
    expect(pinned.pinned).toBe(true);
    expect(pinned.version).toBe("v1");
    expect(pinned.content_hash).toBe(storedV1?.content_hash);
    expect(charactersOf(pinned.components[0])).toBe("Version one");
    expect(charactersOf(store.getDocument().components[0])).toBe("Version two");

    const opened = fromJson(toJson(store.getDocument()));
    const openedPin = resolvePinnedLibrary(opened);
    expect(openedPin.pinned).toBe(true);
    expect(openedPin.content_hash).toBe(storedV1?.content_hash);
    expect(charactersOf(openedPin.components[0])).toBe("Version one");
    expect(charactersOf(opened.components[0])).toBe("Version two");

    store.undo();
    expect(resolvePinnedLibrary(store.getDocument()).pinned).toBe(false);
    expect(charactersOf(resolvePinnedLibrary(store.getDocument()).components[0])).toBe("Version two");
    store.redo();
    expect(resolvePinnedLibrary(store.getDocument()).version).toBe("v1");

    writeEvidence(
      "DS11",
      "release-hashes.json",
      `${JSON.stringify(
        {
          v1: storedV1?.content_hash,
          v2: storedV2?.content_hash,
          pin: "v1",
          pinned_text: charactersOf(pinned.components[0]),
          live_text: charactersOf(store.getDocument().components[0]),
          contract_changes: storedV2?.manifest.contract_changes,
        },
        null,
        2
      )}\n`
    );
  });

  it("a pin decides what instances are: their picture, their fields and what a detached one becomes", () => {
    const first: Component = { ...releaseCard("Version one"), overrides_whitelist: ["rel-title.text.characters"] };
    const store = new DocumentStore({ document: baseDoc([first], []) });
    const run = (...operations: Operation[]) => {
      const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
      if (!result.ok) throw new Error(result.error.message);
      return store.getDocument();
    };
    const text = (characters: string) => ({ id: parseId("rel-title"), patch: { text: { characters, font_size: 16, font_id: PINNED_FONT_ID } } });
    run({ kind: "PublishLibraryRelease", version: "v1" });
    const live = run({ kind: "UpdateComponent", id: parseId("comp-card"), patch: { overrides_whitelist: [], node_patches: [text("Version two")] } });
    expect(documentInUse(live)).toBe(live);
    run({ kind: "CreateComponent", component: { ...releaseCard("Newer"), id: parseId("comp-new"), name: "New", root_node_id: parseId("new-root"), nodes: [makeNode("new-root", "frame", null)] } });

    const pinned = run({ kind: "PinLibraryRelease", version: "v1" });
    const shown = documentInUse(pinned);
    expect(shown.components.map((component) => component.id.value)).toEqual(["comp-card", "comp-new"]);
    expect(charactersOf(shown.components[0])).toBe("Version one");
    expect(charactersOf(pinned.components[0])).toBe("Version two");
    // Asked again it is the same, also for the answer itself.
    expect(documentInUse(pinned)).toBe(shown);
    expect(documentInUse(shown)).toBe(shown);

    run({ kind: "CreateInstance", id: parseId("inst"), component_id: parseId("comp-card"), page_id: pinned.manifest.pages[0]!.id });

    // v1 has the field, the current component does not: under the pin it can be set.
    run({ kind: "SetOverride", instance_id: parseId("inst"), key: "rel-title.text.characters", value: "Mine" });
    run({ kind: "ResetOverride", instance_id: parseId("inst") });
    const detached = run({ kind: "DetachInstance", instance_id: parseId("inst") });
    expect(detached.manifest.pages[0]!.nodes.find((node) => node.text)?.text?.characters).toBe("Version one");

    // A plain edit on a page leaves the components the same object, so the engine gets a small change.
    const before = documentInUse(store.getSnapshot() as Document).components;
    run({ kind: "UpdateNode", id: detached.manifest.pages[0]!.nodes[0]!.id, patch: { name: "Mine" } });
    expect(documentInUse(store.getSnapshot() as Document).components).toBe(before);

    const free = run({ kind: "PinLibraryRelease", version: null });
    expect(documentInUse(free)).toBe(free);
    expect(charactersOf(documentInUse(free).components[0])).toBe("Version two");
  });

  it("rejects a second content under the same version", () => {
    const store = new DocumentStore({ document: baseDoc([releaseCard("Version one")], []) });
    expect(
      store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "PublishLibraryRelease", version: "v1" }],
      }).ok
    ).toBe(true);
    const before = canonicalJson(store.getDocument());
    const revision = store.getRevision();
    const existingHash = store.getDocument().library?.releases[0]?.content_hash;
    expect(
      store.applyBatch({
        expected_revision: revision,
        operations: [
          {
            kind: "UpdateComponent",
            id: parseId("comp-card"),
            patch: {
              node_patches: [
                {
                  id: parseId("rel-title"),
                  patch: { text: { characters: "Intruder", font_size: 16, font_id: PINNED_FONT_ID } },
                },
              ],
            },
          },
          { kind: "PublishLibraryRelease", version: "v1" },
        ],
      })
    ).toMatchObject({
      ok: false,
      error: { code: "LIBRARY_VERSION" },
    });
    expect(store.getRevision()).toBe(revision);
    expect(canonicalJson(store.getDocument())).toBe(before);
    expect(store.getDocument().library?.releases).toHaveLength(1);
    expect(store.getDocument().library?.releases[0]?.content_hash).toBe(existingHash);
    expect(charactersOf(store.getDocument().library?.releases[0]?.components[0])).toBe("Version one");
    expect(charactersOf(store.getDocument().components[0])).toBe("Version one");
  });
});

function plainComponent(id: string, text: string): Component {
  const root = `${id}-root`;
  const title = `${id}-title`;
  return {
    id: parseId(id),
    name: id,
    root_node_id: parseId(root),
    nodes: [
      makeNode(root, "frame", null, { children: [parseId(title)] }),
      makeNode(title, "text", root, {
        text: { characters: text, font_size: 14, font_id: PINNED_FONT_ID },
      }),
    ],
    overrides_whitelist: [],
  };
}

describe("DS12 component deprecation", () => {
  it("keeps an existing instance working and suggests the replacement for a new selection", () => {
    const instance = makeNode("inst-old", "instance", null, {
      component_ref: parseId("comp-old"),
    });
    const store = new DocumentStore({
      document: baseDoc([plainComponent("comp-old", "Old card"), plainComponent("comp-new", "New card")], [instance]),
    });
    const deprecated = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateComponent",
          id: parseId("comp-old"),
          patch: {
            deprecation: {
              message: "Use the replacement card.",
              replacement_id: parseId("comp-new"),
              date: "2026-12-19",
            },
          },
        },
      ],
    });
    expect(deprecated.ok).toBe(true);
    const doc = store.getDocument();
    const kept = doc.manifest.pages[0]?.nodes.find((node) => node.id.value === "inst-old");
    expect(kept?.kind).toBe("instance");
    expect(kept?.component_ref?.value).toBe("comp-old");
    const resolved = resolveInstance(doc, kept!);
    expect(resolved.diagnostics.some((item) => item.code === "missing_source")).toBe(false);
    const suggestion = suggestComponentSelection(doc, parseId("comp-old"));
    expect(suggestion).toMatchObject({
      suggested_id: "comp-new",
      deprecated: true,
      message: "Use the replacement card.",
      date: "2026-12-19",
    });
    const report = componentDeprecationReport(doc, parseId("comp-old"));
    expect(report).toMatchObject({
      instance_ids: ["inst-old"],
      replacement_id: "comp-new",
      date: "2026-12-19",
    });
    if ("ok" in suggestion) throw new Error(suggestion.error);
    const created = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateInstance",
          id: parseId("inst-new"),
          component_id: parseId(suggestion.suggested_id),
          page_id: parseId("page-1"),
        },
      ],
    });
    expect(created.ok).toBe(true);
    const after = store.getDocument();
    expect(after.manifest.pages[0]?.nodes.map((node) => node.id.value).sort()).toEqual(["inst-new", "inst-old"]);
    expect(after.manifest.pages[0]?.nodes.find((node) => node.id.value === "inst-new")?.component_ref?.value).toBe(
      "comp-new"
    );
    const opened = fromJson(toJson(after));
    expect(opened.components.find((component) => component.id.value === "comp-old")?.deprecation?.replacement_id?.value).toBe(
      "comp-new"
    );
    store.undo();
    store.undo();
    expect(store.getDocument().components.find((component) => component.id.value === "comp-old")?.deprecation).toBeUndefined();
    expect(store.getDocument().manifest.pages[0]?.nodes).toHaveLength(1);

    writeEvidence(
      "DS12",
      "update-scenario.json",
      `${JSON.stringify({ suggestion, report, kept_instance: "inst-old", new_instance: "inst-new" }, null, 2)}\n`
    );
  });

  it("does not delete instances when the deprecation has no replacement", () => {
    const instance = makeNode("inst-old", "instance", null, { component_ref: parseId("comp-old") });
    const store = new DocumentStore({
      document: baseDoc([plainComponent("comp-old", "Old card")], [instance]),
    });
    const beforeIds = store.getDocument().manifest.pages[0]?.nodes.map((node) => node.id.value);
    const result = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateComponent",
          id: parseId("comp-old"),
          patch: {
            deprecation: {
              message: "No replacement yet.",
              replacement_id: null,
              date: "2026-12-19",
            },
          },
        },
      ],
    });
    expect(result.ok).toBe(true);
    const doc = store.getDocument();
    expect(doc.manifest.pages[0]?.nodes.map((node) => node.id.value)).toEqual(beforeIds);
    expect(doc.components.find((component) => component.id.value === "comp-old")).toBeTruthy();
    const suggestion = suggestComponentSelection(doc, parseId("comp-old"));
    expect(suggestion).toMatchObject({ suggested_id: "comp-old", replacement_id: null, deprecated: true });
    const kept = doc.manifest.pages[0]?.nodes[0];
    expect(resolveInstance(doc, kept!).diagnostics.some((item) => item.code === "missing_source")).toBe(false);
  });
});

function migrationDocument(count: number, badLast: boolean): Document {
  const source = plainComponent("comp-old", "Old");
  source.properties = [{ name: "label", type: "text", default: "Old" }];
  const target = plainComponent("comp-new", "New");
  target.properties = [{ name: "caption", type: "text", default: "New" }];
  const nodes = Array.from({ length: count }, (_, index) => {
    const overrides: Record<string, unknown> = { label: `Item ${index}` };
    if (badLast && index === count - 1) overrides.legacyFlag = true;
    return makeNode(`inst-${String(index).padStart(2, "0")}`, "instance", null, {
      component_ref: parseId("comp-old"),
      overrides,
    });
  });
  return baseDoc([source, target], nodes);
}

const MIGRATION_MAP = [{ from: "label", to: "caption" }];
const MIGRATION_IDS = Array.from({ length: 20 }, (_, index) => parseId(`inst-${String(index).padStart(2, "0")}`));

describe("DS13 instance migration", () => {
  it("migrates 20 instances, keeps mapped overrides, and undoes the batch", () => {
    const store = new DocumentStore({ document: migrationDocument(20, false) });
    const before = canonicalJson(store.getDocument());
    const plan = planInstanceMigration(store.getDocument(), {
      instance_ids: MIGRATION_IDS,
      target_component_id: parseId("comp-new"),
      field_map: MIGRATION_MAP,
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.value.dry_run).toBe(true);
    expect(plan.value.blocked).toBe(false);
    expect(plan.value.instances).toHaveLength(20);
    expect(canonicalJson(store.getDocument())).toBe(before);
    const revision = store.getRevision();
    const preview = store.previewBatch({
      expected_revision: revision,
      operations: [
        {
          kind: "MigrateInstances",
          instance_ids: MIGRATION_IDS,
          target_component_id: parseId("comp-new"),
          field_map: MIGRATION_MAP,
          confirm: true,
        },
      ],
    });
    expect(preview.ok).toBe(true);
    expect(store.getRevision()).toBe(revision);
    expect(canonicalJson(store.getDocument())).toBe(before);
    const applied = store.applyBatch({
      expected_revision: revision,
      operations: [
        {
          kind: "MigrateInstances",
          instance_ids: MIGRATION_IDS,
          target_component_id: parseId("comp-new"),
          field_map: MIGRATION_MAP,
          confirm: true,
        },
      ],
    });
    expect(applied.ok).toBe(true);
    const nodes = store.getDocument().manifest.pages[0]?.nodes ?? [];
    expect(nodes).toHaveLength(20);
    for (const [index, node] of nodes.entries()) {
      expect(node.id.value).toBe(`inst-${String(index).padStart(2, "0")}`);
      expect(node.component_ref?.value).toBe("comp-new");
      expect(node.overrides).toEqual({ caption: `Item ${index}` });
    }
    store.undo();
    const restored = store.getDocument().manifest.pages[0]?.nodes ?? [];
    for (const [index, node] of restored.entries()) {
      expect(node.component_ref?.value).toBe("comp-old");
      expect(node.overrides).toEqual({ label: `Item ${index}` });
    }
    store.redo();
    expect(store.getDocument().manifest.pages[0]?.nodes[0]?.overrides).toEqual({ caption: "Item 0" });

    writeEvidence(
      "DS13",
      "migration-report.json",
      `${JSON.stringify(
        {
          count: 20,
          blocked: plan.value.blocked,
          sample: plan.value.instances.slice(0, 2),
          after_undo_component: "comp-old",
          after_redo_override: { caption: "Item 0" },
        },
        null,
        2
      )}\n`
    );
  });

  it("blocks the whole confirmed batch when one instance has an unresolved conflict", () => {
    const store = new DocumentStore({ document: migrationDocument(20, true) });
    const before = canonicalJson(store.getDocument());
    const revision = store.getRevision();
    const plan = planInstanceMigration(store.getDocument(), {
      instance_ids: MIGRATION_IDS,
      target_component_id: parseId("comp-new"),
      field_map: MIGRATION_MAP,
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.value.blocked).toBe(true);
    expect(plan.value.instances[19]?.conflicts.some((conflict) => conflict.field === "override.legacyFlag")).toBe(true);
    expect(canonicalJson(store.getDocument())).toBe(before);
    const applied = store.applyBatch({
      expected_revision: revision,
      operations: [
        {
          kind: "MigrateInstances",
          instance_ids: MIGRATION_IDS,
          target_component_id: parseId("comp-new"),
          field_map: MIGRATION_MAP,
          confirm: true,
        },
      ],
    });
    expect(applied.ok).toBe(false);
    if (applied.ok) return;
    expect(applied.error.code).toBe("MIGRATION_BLOCKED");
    expect(store.getRevision()).toBe(revision);
    expect(canonicalJson(store.getDocument())).toBe(before);
    expect(store.getDocument().manifest.pages[0]?.nodes.every((node) => node.component_ref?.value === "comp-old")).toBe(
      true
    );
  });
});

function variantCard(): Component {
  const component = plainComponent("comp-card", "Card");
  component.variant_axes = [{ name: "tone", values: ["primary", "test"], default_value: "primary" }];
  component.variants = [
    { combination: { tone: "primary" }, properties: {} },
    { combination: { tone: "test" }, properties: {} },
  ];
  return component;
}

describe("DS15 code consistency", () => {
  it("points at instances of a variant removed from the code contract", () => {
    const nodes = [
      makeNode("inst-primary", "instance", null, {
        component_ref: parseId("comp-card"),
        variant: { tone: "primary" },
      }),
      makeNode("inst-test-a", "instance", null, {
        component_ref: parseId("comp-card"),
        variant: { tone: "test" },
      }),
      makeNode("inst-test-b", "instance", null, {
        component_ref: parseId("comp-card"),
        variant: { tone: "test" },
      }),
    ];
    const store = new DocumentStore({ document: baseDoc([variantCard()], nodes) });
    expect(
      store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "PublishLibraryRelease", version: "v1" }],
      }).ok
    ).toBe(true);
    const checked = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "RecordCodeConsistency",
          code_contracts: [
            {
              component_id: "comp-card",
              variants: [{ tone: "primary" }],
              properties: [],
            },
          ],
        },
      ],
    });
    expect(checked.ok).toBe(true);
    const report = compareLibraryToCode(store.getDocument(), [
      { component_id: "comp-card", variants: [{ tone: "primary" }], properties: [] },
    ]);
    expect(report.ok).toBe(true);
    if (!report.ok) return;
    expect(report.value.status).toBe("verified");
    expect(report.value.mapping?.components[0]?.missing_in_code).toEqual([{ tone: "test" }]);
    expect(report.value.mapping?.components[0]?.threatened_instance_ids).toEqual(["inst-test-a", "inst-test-b"]);
    const stored = structuredClone(store.getDocument().library?.code_consistency?.last_mapping);
    const unavailable = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "RecordCodeConsistency", code_contracts: null }],
    });
    expect(unavailable.ok).toBe(true);
    const after = store.getDocument();
    expect(after.library?.code_consistency?.verified).toBe(false);
    expect(after.library?.code_consistency?.last_mapping).toEqual(stored);
    const closed = compareLibraryToCode(after, null);
    expect(closed.ok).toBe(true);
    if (!closed.ok) return;
    expect(closed.value.message).toBe("not verified");
    expect(closed.value.kept_previous_mapping).toBe(true);
    expect(closed.value.mapping).toEqual(stored);
    const opened = fromJson(toJson(after));
    expect(opened.library?.code_consistency?.verified).toBe(false);
    expect(opened.library?.code_consistency?.last_mapping).toEqual(stored);
    store.undo();
    expect(store.getDocument().library?.code_consistency?.verified).toBe(true);

    writeEvidence(
      "DS15",
      "discrepancy-report.json",
      `${JSON.stringify({ verified: report.value, unavailable: closed.value }, null, 2)}\n`
    );
  });
});

describe("DS11/DS15 stage 3: library diff and code-contract parsing for the UI", () => {
  it("diffLibraryRecords separates added, removed, contract-changed and look-only changes", () => {
    const base = [releaseCard("A"), { ...releaseCard("B"), id: parseId("comp-gone"), name: "Gone" }];
    const lookOnly = [releaseCard("A changed"), base[1]!];
    const withNew = [...base, { ...releaseCard("C"), id: parseId("comp-new"), name: "New" }];
    const contract = [
      { ...releaseCard("A"), properties: [{ name: "x", type: "boolean" as const, default: true }] },
      base[1]!,
    ];
    const rec = (list: Component[]) => libraryRecordsOf(list);
    expect(diffLibraryRecords(rec(base), rec(base))).toEqual([]);
    expect(diffLibraryRecords(rec(base), rec(lookOnly)).map((d) => `${d.component_id}:${d.change}`)).toEqual([
      "comp-card:content_changed",
    ]);
    expect(diffLibraryRecords(rec(base), rec(withNew)).map((d) => `${d.component_id}:${d.change}`)).toEqual([
      "comp-new:added",
    ]);
    expect(diffLibraryRecords(rec(base), rec(contract)).map((d) => `${d.component_id}:${d.change}`)).toEqual([
      "comp-card:contract_changed",
    ]);
    expect(diffLibraryRecords(rec(withNew), rec(base)).map((d) => `${d.component_id}:${d.change}`)).toEqual([
      "comp-new:removed",
    ]);
  });

  it("a release manifest and the live library produce the same fingerprints", () => {
    const store = new DocumentStore({ document: baseDoc([releaseCard("One")], []) });
    store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "PublishLibraryRelease", version: "v1" }] });
    const doc = store.getDocument();
    expect(libraryRecordsOf(doc.components)).toEqual(doc.library!.releases[0]!.manifest.components);
  });

  it("parseCodeContracts accepts arrays and { components }, and rejects malformed input with every reason", () => {
    const ok = parseCodeContracts({ components: [{ component_id: "c", variants: [{ tone: "a" }], properties: [{ name: "p", type: "text" }] }] });
    expect(ok).toEqual({ ok: true, value: [{ component_id: "c", variants: [{ tone: "a" }], properties: [{ name: "p", type: "text" }] }] });
    expect(parseCodeContracts([{ component_id: "c", variants: [] }]).ok).toBe(true);
    const bad = parseCodeContracts([{ component_id: "", variants: [] }, { component_id: "d", variants: [{ tone: 1 }] }, { component_id: "d", variants: "x" }]);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.length).toBeGreaterThanOrEqual(3);
    expect(parseCodeContracts("nope").ok).toBe(false);
    expect(parseCodeContracts(null).ok).toBe(false);
  });
});
