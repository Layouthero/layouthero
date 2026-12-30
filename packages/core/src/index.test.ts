import { describe, it, expect } from "vitest";
import {
  parseId,
  validate,
  validateStrict,
  validateTextBody,
  PINNED_FONT_ID,
  toJson,
  semanticSnapshotJson,
  fromJson,
  parseDocumentJson,
  migrate,
  migrateWithBackup,
  repairLegacyDocumentWithBackup,
  FORMAT_VERSION,
  MAX_DOCUMENT_BYTES,
  MAX_NODE_DEPTH,
  MAX_COORDINATE,
  ValidationError,
  type Document,
  type Node,
  type Page,
  type Token,
} from "./index";

function makeRect(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [100, 100],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    text: overrides.text ?? null,
  };
}

function makePage(idValue: string, nodes: Node[], orderedRootIds: string[]): Page {
  return {
    id: parseId(idValue),
    name: `page-${idValue}`,
    nodes,
    ordered_root_ids: orderedRootIds.map((v) => parseId(v)),
  };
}

function makeDocument(pages: Page[]): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Test",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages,
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

describe("unpublished text body", () => {
  it("keeps older documents free of a text key and does not copy name into characters", () => {
    const root = makeRect("root", { name: "label", kind: "text" });
    const document = makeDocument([makePage("page-1", [root], ["root"])]);
    const wire = JSON.parse(toJson(document)) as { manifest: { pages: Array<{ nodes: Array<Record<string, unknown>> }> } };
    expect(wire.manifest.pages[0]?.nodes[0]?.text).toBeUndefined();
    expect(validate(document).ok).toBe(true);

    const withText = makeRect("root", {
      name: "label",
      kind: "text",
      text: { characters: "O", font_size: 16, font_id: "inter-regular-4.0" },
    });
    const textDoc = makeDocument([makePage("page-1", [withText], ["root"])]);
    const round = fromJson(toJson(textDoc));
    expect(round.manifest.pages[0]?.nodes[0]?.name).toBe("label");
    expect(round.manifest.pages[0]?.nodes[0]?.text?.characters).toBe("O");
    expect(validateStrict(round).ok).toBe(true);

    const tracked = makeRect("root", {
      name: "label",
      kind: "text",
      text: { characters: "O", font_size: 16, font_id: "inter-regular-4.0", tracking: 4 },
    });
    const trackedDoc = fromJson(toJson(makeDocument([makePage("page-1", [tracked], ["root"])])));
    expect(trackedDoc.manifest.pages[0]?.nodes[0]?.text?.tracking).toBe(4);
    expect(trackedDoc.manifest.pages[0]?.nodes[0]?.name).toBe("label");

    // Direct inspector/text helper validation & wire rejection for malformed text payloads.
    expect(validateTextBody({ characters: "Hi", font_size: 14, font_id: PINNED_FONT_ID })).toBeNull();
    expect(validateTextBody({ characters: "Hi", font_size: 0, font_id: PINNED_FONT_ID })?.code).toBe(
      "INVALID_TYPE"
    );
    expect(validateTextBody({ characters: "Hi", font_size: 14, font_id: "" })?.code).toBe(
      "INVALID_TYPE"
    );
    const badWire = JSON.parse(toJson(document)) as {
      manifest: { pages: Array<{ nodes: Array<Record<string, unknown>> }> };
    };
    badWire.manifest.pages[0]!.nodes[0]!.text = "not-an-object";
    expect(() => fromJson(JSON.stringify(badWire))).toThrow(ValidationError);
  });
});

describe("Document v1 schema", () => {
  it("accepts a valid minimal document", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const doc = makeDocument([page]);
    const result = validate(doc);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.manifest.format_version).toBe(FORMAT_VERSION);
  });

  it("rejects empty id", () => {
    expect(() => parseId("")).toThrow();
  });

  it("rejects id longer than 128 chars", () => {
    expect(() => parseId("x".repeat(200))).toThrow();
  });

  it("roundtrips through JSON", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const doc = makeDocument([page]);
    const json = toJson(doc);
    const back = fromJson(json);
    expect(back).toEqual(doc);
  });

  it("rejects dangling root reference", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root", "missing"]);
    const doc = makeDocument([page]);
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("DANGLING_REFERENCE");
  });

  it("rejects non-finite geometry", () => {
    const root = makeRect("root", { geometry: { x: NaN, y: 0, width: 10, height: 10, rotation: 0 } });
    const page = makePage("page-1", [root], ["root"]);
    const doc = makeDocument([page]);
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NONFINITE_GEOMETRY");
  });

  it("rejects negative dimension", () => {
    const root = makeRect("root", { geometry: { x: 0, y: 0, width: -5, height: 10, rotation: 0 } });
    const page = makePage("page-1", [root], ["root"]);
    const doc = makeDocument([page]);
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_DIMENSION");
  });

  it("rejects duplicate page id", () => {
    const root = makeRect("root");
    const page1 = makePage("page-1", [root], ["root"]);
    const page2 = makePage("page-1", [], []);
    const doc = makeDocument([page1, page2]);
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("DUPLICATE_ID");
  });

  it("rejects hierarchy cycle", () => {
    const a = makeRect("a", { parent_id: parseId("b"), children: [parseId("b")] });
    const b = makeRect("b", { parent_id: parseId("a"), children: [parseId("a")] });
    const page = makePage("page-1", [a, b], ["a"]);
    const doc = makeDocument([page]);
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("HIERARCHY_CYCLE");
  });

  it("rejects dangling child reference", () => {
    const root = makeRect("root", { children: [parseId("missing")] });
    const page = makePage("page-1", [root], ["root"]);
    const doc = makeDocument([page]);
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("DANGLING_REFERENCE");
  });

  it("rejects token alias cycle", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const a: Token = {
      id: parseId("token-a"),
      name: "A",
      kind: { kind: "color" },
      value: { r: 0, g: 0, b: 0, a: 255 },
      alias: parseId("token-b"),
    };
    const b: Token = {
      id: parseId("token-b"),
      name: "B",
      kind: { kind: "color" },
      value: { r: 0, g: 0, b: 0, a: 255 },
      alias: parseId("token-a"),
    };
    const doc = { ...makeDocument([page]), tokens: [a, b] };
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("ALIAS_CYCLE");
  });

  it("rejects unknown token alias", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const t: Token = {
      id: parseId("token-t"),
      name: "T",
      kind: { kind: "color" },
      value: {},
      alias: parseId("missing-token"),
    };
    const doc = { ...makeDocument([page]), tokens: [t] };
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("UNKNOWN_ALIAS");
  });

  it("accepts valid token with no alias", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const t: Token = {
      id: parseId("token-t"),
      name: "T",
      kind: { kind: "color" },
      value: { r: 0, g: 0, b: 0, a: 255 },
      alias: null,
    };
    const doc = { ...makeDocument([page]), tokens: [t] };
    const result = validate(doc);
    expect(result.ok).toBe(true);
  });

  it("roundtrip preserves format version", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const doc = makeDocument([page]);
    const json = toJson(doc);
    const back = fromJson(json);
    expect(back.manifest.format_version).toBe(FORMAT_VERSION);
  });

  it("migrate keeps current version unchanged", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const doc = makeDocument([page]);
    const migrated = migrate(doc);
    expect(migrated.manifest.format_version).toBe(FORMAT_VERSION);
    expect(migrated.manifest.revision).toBe(doc.manifest.revision);
  });

  it("migrate bumps older format version", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const base = makeDocument([page]);
    const doc: Document = {
      ...base,
      manifest: { ...base.manifest, format_version: 0 as unknown as 1 },
    };
    const migrated = migrate(doc);
    expect(migrated.manifest.format_version).toBe(FORMAT_VERSION);
    expect(migrated.manifest.revision).toBe(2);
  });

  it("omits created_at and updated_at from the semantic snapshot and keeps integer numbers", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const doc = makeDocument([page]);
    const shifted = {
      ...doc,
      manifest: {
        ...doc.manifest,
        created_at: "2099-01-01T00:00:00.000Z",
        updated_at: "2099-01-02T00:00:00.000Z",
      },
    };
    expect(semanticSnapshotJson(doc)).toBe(semanticSnapshotJson(shifted));
    expect(semanticSnapshotJson(doc)).not.toContain("created_at");
    expect(toJson(doc)).toContain('"x":0');
    expect(toJson(doc)).not.toContain("0.0");
  });

  it("produces deterministic canonical JSON regardless of overrides key order", () => {
    const n1 = makeRect("root", { overrides: { b: 2, a: { y: 1, x: 0 } } });
    const n2 = makeRect("root", { overrides: { a: { x: 0, y: 1 }, b: 2 } });
    const d1 = makeDocument([makePage("page-1", [n1], ["root"])]);
    const d2 = makeDocument([makePage("page-1", [n2], ["root"])]);
    expect(toJson(d1)).toBe(toJson(d2));
    expect(parseDocumentJson(toJson(d1)).ok).toBe(true);
  });

  it("rejects unsupported/unknown versions in validate, parseDocumentJson, and migrate", () => {
    const root = makeRect("root");
    const base = makeDocument([makePage("page-1", [root], ["root"])]);

    for (const badVersion of [0, 2, 99, -1]) {
      const doc = {
        ...base,
        manifest: { ...base.manifest, format_version: badVersion as unknown as 1 },
      };
      const res = validate(doc);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe("UNSUPPORTED_VERSION");
    }

    for (const unknownVersion of [2, 99, -1]) {
      const doc = {
        ...base,
        manifest: { ...base.manifest, format_version: unknownVersion as unknown as 1 },
      };
      expect(() => migrate(doc)).toThrowError(ValidationError);
      const res = migrateWithBackup(doc);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe("UNSUPPORTED_VERSION");
    }
  });

  it("migrateWithBackup retains exact backup for v0 and validates migrated document", () => {
    const rawV0 = ` ${JSON.stringify({
      notes: "synthetic",
      manifest: {
        format_version: 0,
        document_id: { value: "doc-v0" },
        project_id: { value: "proj-v0" },
        title: "Legacy V0",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        pages: [
          {
            id: { value: "page-1" },
            name: "Page 1",
            nodes: [
              {
                id: { value: "root" },
                kind: "frame",
                name: "Root",
                parent_id: null,
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 0, y: 0, width: 390, height: 844, rotation: 0 },
                layout: { kind: "none" },
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: { kind: "none" },
              },
            ],
            ordered_root_ids: [{ value: "root" }],
          },
        ],
        revision: 1,
      },
      components: [
        {
          id: { value: "comp-badge" },
          name: "Badge",
          root_node_id: { value: "badge-root" },
          nodes: [
            {
              id: { value: "badge-root" },
              kind: "frame",
              name: "Badge",
              parent_id: null,
              children: [{ value: "badge-label" }],
              visible: true,
              locked: false,
              geometry: { x: 0, y: 0, width: 80, height: 24, rotation: 0 },
              layout: { kind: "none" },
              size_mode: ["hug", "fixed"],
              min: [0, 0],
              max: [1000, 1000],
              paint: { kind: "none" },
            },
            {
              id: { value: "badge-label" },
              kind: "text",
              name: "Label",
              parent_id: { value: "badge-root" },
              children: [],
              visible: true,
              locked: false,
              geometry: { x: 0, y: 0, width: 40, height: 16, rotation: 0 },
              layout: { kind: "none" },
              size_mode: ["fill", "fixed"],
              min: [0, 0],
              max: [1000, 1000],
              paint: { kind: "none" },
            },
          ],
        },
      ],
    })} `;

    const migrated = migrateWithBackup(rawV0);
    expect(migrated.ok).toBe(true);
    if (migrated.ok) {
      expect(migrated.value.migrated).toBe(true);
      expect(migrated.value.backup).toBe(rawV0);
      expect(migrated.value.document.manifest.format_version).toBe(FORMAT_VERSION);
      expect(migrated.value.document.manifest.revision).toBe(2);
      expect(migrated.value.document.components[0]?.name).toBe("Badge");
      expect(migrated.value.document.components[0]?.overrides_whitelist).toEqual([]);
      expect(migrated.value.document.components[0]?.nodes[0]?.asset_ref).toBeNull();
      expect(migrated.value.document.components[0]?.nodes[0]?.overrides).toEqual({});
      expect(migrated.value.document.components[0]?.nodes[0]?.geometry.width).toBe(80);
      expect(validateStrict(migrated.value.document).ok).toBe(true);

      const noop = migrateWithBackup(migrated.value.document);
      expect(noop.ok).toBe(true);
      if (noop.ok) {
        expect(noop.value.migrated).toBe(false);
        expect(noop.value.backup).toBeNull();
      }
    }

    // Invalid v0 payload must fail validation during migration.
    const invalidV0 = rawV0.replace('"width":390', '"width":-10');
    const badRes = migrateWithBackup(invalidV0);
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) expect(badRes.error.code).toBe("INVALID_DIMENSION");

    const overflow = JSON.parse(rawV0.trim()) as { manifest: { revision: number; document_id: unknown } };
    overflow.manifest.revision = Number.MAX_SAFE_INTEGER;
    const overflowRes = migrateWithBackup(JSON.stringify(overflow));
    expect(overflowRes.ok).toBe(false);
    if (!overflowRes.ok) expect(overflowRes.error.code).toBe("INVALID_FORMAT");

    overflow.manifest.revision = 1;
    overflow.manifest.document_id = 12;
    const unsupported = migrateWithBackup(JSON.stringify(overflow));
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) expect(unsupported.error.code).toBe("INVALID_FORMAT");
  });

  it("rejects malformed JSON, invalid types, empty id, and oversized payloads", () => {
    const malformed = parseDocumentJson("{bad json");
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.error.code).toBe("INVALID_FORMAT");

    const badType = parseDocumentJson(
      JSON.stringify({
        manifest: {
          format_version: 1,
          document_id: { value: "doc-1" },
          project_id: { value: "proj-1" },
          title: "Bad",
          created_at: "0",
          updated_at: "0",
          pages: "not-an-array",
          active_branch: null,
          revision: 1,
        },
        tokens: [],
        components: [],
      })
    );
    expect(badType.ok).toBe(false);
    if (!badType.ok) expect(badType.error.code).toBe("INVALID_TYPE");

    expect(() => fromJson(JSON.stringify({ manifest: { format_version: "1" } }))).toThrowError(
      ValidationError
    );

    const emptyIdDoc = makeDocument([
      makePage("page-1", [{ ...makeRect("root"), id: { value: "" } }], ["root"]),
    ]);
    const emptyIdRes = validate(emptyIdDoc);
    expect(emptyIdRes.ok).toBe(false);
    if (!emptyIdRes.ok) expect(emptyIdRes.error.code).toBe("INVALID_ID");

    const oversized = " ".repeat(MAX_DOCUMENT_BYTES + 1);
    const oversizedRes = parseDocumentJson(oversized);
    expect(oversizedRes.ok).toBe(false);
    if (!oversizedRes.ok) expect(oversizedRes.error.code).toBe("OVERSIZED");
  });

  it("rejects duplicate IDs across nodes and components", () => {
    const root = makeRect("root");
    const compRoot = makeRect("root");
    const doc: Document = {
      ...makeDocument([makePage("page-1", [root], ["root"])]),
      components: [
        {
          id: parseId("comp-1"),
          name: "Comp",
          root_node_id: compRoot.id,
          nodes: [compRoot],
          overrides_whitelist: [],
        },
      ],
    };
    const res = validate(doc);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("DUPLICATE_ID");
  });

  it("rejects dangling parent_id, component_ref, and ambiguous parent/child", () => {
    const root = makeRect("root", { parent_id: parseId("missing-parent") });
    const res1 = validate(makeDocument([makePage("page-1", [root], ["root"])]));
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.error.code).toBe("DANGLING_REFERENCE");

    const withComp = makeRect("root", { component_ref: parseId("missing-comp") });
    const res2 = validate(makeDocument([makePage("page-1", [withComp], ["root"])]));
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.error.code).toBe("DANGLING_REFERENCE");

    // Duplicate child in node.children is rejected immediately by validate()
    const dupChild = makeRect("c1", { parent_id: parseId("root") });
    const dupParent = makeRect("root", { children: [dupChild.id, dupChild.id] });
    const resDup = validate(makeDocument([makePage("page-1", [dupParent, dupChild], ["root"])]));
    expect(resDup.ok).toBe(false);
    if (!resDup.ok) expect(resDup.error.code).toBe("AMBIGUOUS_PARENT_CHILD");

    // Root with a parent, and a child that is also an ordered root (re-entry).
    // Both `validate` and `validateStrict` reject it (aligned with Rust `validate`).
    const r1 = makeRect("r1", { children: [parseId("r2")] });
    const r2 = makeRect("r2", { parent_id: r1.id });
    const rooted = makeDocument([makePage("page-1", [r1, r2], ["r1", "r2"])]);
    const valRoot = validate(rooted);
    expect(valRoot.ok).toBe(false);
    if (!valRoot.ok) expect(valRoot.error.code).toBe("AMBIGUOUS_PARENT_CHILD");
    const res3 = validateStrict(rooted);
    expect(res3.ok).toBe(false);
    if (!res3.ok) expect(res3.error.code).toBe("AMBIGUOUS_PARENT_CHILD");
    const parsedRoot = parseDocumentJson(toJson(rooted));
    expect(parsedRoot.ok).toBe(false);
    if (!parsedRoot.ok) expect(parsedRoot.error.code).toBe("AMBIGUOUS_PARENT_CHILD");

    // Diamond / multi-parent child is rejected by both `validate` and `validateStrict`.
    const a = makeRect("a", { parent_id: parseId("root"), children: [parseId("c")] });
    const b = makeRect("b", { parent_id: parseId("root"), children: [parseId("c")] });
    const c = makeRect("c", { parent_id: parseId("a") });
    const top = makeRect("root", { children: [a.id, b.id] });
    const diamond = makeDocument([makePage("page-1", [top, a, b, c], ["root"])]);
    const valDiamond = validate(diamond);
    expect(valDiamond.ok).toBe(false);
    if (!valDiamond.ok) expect(valDiamond.error.code).toBe("AMBIGUOUS_PARENT_CHILD");
    const res4 = validateStrict(diamond);
    expect(res4.ok).toBe(false);
    if (!res4.ok) expect(res4.error.code).toBe("AMBIGUOUS_PARENT_CHILD");
    const parsedDiamond = parseDocumentJson(toJson(diamond));
    expect(parsedDiamond.ok).toBe(false);

    // Strict validation catches orphan node
    const orphan = makeRect("orphan");
    const docOrphan = makeDocument([makePage("page-1", [makeRect("root"), orphan], ["root"])]);
    expect(validate(docOrphan).ok).toBe(true);
    const strictRes = validateStrict(docOrphan);
    expect(strictRes.ok).toBe(false);
    if (!strictRes.ok) expect(strictRes.error.code).toBe("AMBIGUOUS_PARENT_CHILD");
  });

  it("rejects disconnected children cycles and parent_id cycles", () => {
    const root = makeRect("root");
    const a = makeRect("a", { children: [parseId("b")] });
    const b = makeRect("b", { children: [parseId("a")] });
    const res1 = validate(makeDocument([makePage("page-1", [root, a, b], ["root"])]));
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.error.code).toBe("HIERARCHY_CYCLE");

    const pa = makeRect("pa", { parent_id: parseId("pb") });
    const pb = makeRect("pb", { parent_id: parseId("pa") });
    const res2 = validate(makeDocument([makePage("page-1", [root, pa, pb], ["root"])]));
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.error.code).toBe("HIERARCHY_CYCLE");
  });

  it("rejects token alias type mismatch", () => {
    const page = makePage("page-1", [makeRect("root")], ["root"]);
    const base: Token = {
      id: parseId("tok-space"),
      name: "Space",
      kind: { kind: "spacing" },
      value: 8,
      alias: null,
    };
    const bad: Token = {
      id: parseId("tok-color"),
      name: "Color",
      kind: { kind: "color" },
      value: { r: 0, g: 0, b: 0, a: 255 },
      alias: base.id,
    };
    const res = validate({ ...makeDocument([page]), tokens: [base, bad] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("ALIAS_TYPE_MISMATCH");
  });

  it("rejects invalid layout bounds, min>max, RGBA channels, coordinate bounds, and depth limits", () => {
    const negGap = makeRect("root", {
      layout: { kind: "row", gap: -1001, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    expect(validate(makeDocument([makePage("p", [negGap], ["root"])])).ok).toBe(false);

    const negGridGap = makeRect("root", {
      layout: { kind: "grid", columns: 2, gap: -1, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    expect(validate(makeDocument([makePage("p", [negGridGap], ["root"])])).ok).toBe(false);
    const nanPad = makeRect("root", {
      layout: {
        kind: "column",
        gap: 0,
        padding: { top: Number.POSITIVE_INFINITY, right: 0, bottom: 0, left: 0 },
        align: "start",
      },
    });
    const resPad = validate(makeDocument([makePage("p", [nanPad], ["root"])]));
    expect(resPad.ok).toBe(false);
    if (!resPad.ok) expect(resPad.error.code).toBe("NONFINITE_GEOMETRY");

    const badMinMax = makeRect("root", { min: [200, 0], max: [100, 100] });
    expect(validate(makeDocument([makePage("p", [badMinMax], ["root"])])).ok).toBe(false);

    const badBound = makeRect("root", {
      geometry: { x: 0, y: 0, width: MAX_COORDINATE + 1, height: 10, rotation: 0 },
    });
    expect(validate(makeDocument([makePage("p", [badBound], ["root"])])).ok).toBe(false);

    const badColor = makeRect("root", { paint: { kind: "solid", r: 256, g: 0, b: 0, a: 255 } });
    expect(validate(makeDocument([makePage("p", [badColor], ["root"])])).ok).toBe(false);

    expect(parseId("x".repeat(128)).value.length).toBe(128);
    expect(() => parseId("x".repeat(129))).toThrow();

    const buildChain = (maxDepth: number): Document => {
      const nodes: Node[] = [];
      for (let d = 0; d <= maxDepth; d++) {
        nodes.push(
          makeRect(`n-${d}`, {
            parent_id: d > 0 ? parseId(`n-${d - 1}`) : null,
            children: d < maxDepth ? [parseId(`n-${d + 1}`)] : [],
          })
        );
      }
      return makeDocument([makePage("p", nodes, ["n-0"])]);
    };
    expect(validateStrict(buildChain(MAX_NODE_DEPTH)).ok).toBe(true);
    const overDepth = validate(buildChain(MAX_NODE_DEPTH + 1));
    expect(overDepth.ok).toBe(false);
    if (!overDepth.ok) expect(overDepth.error.code).toBe("DEPTH_EXCEEDED");
  });

  it("reads Rust fixture JSON and existing TypeScript JSON through the document edge", () => {
    const proc = (
      globalThis as unknown as {
        process?: {
          cwd: () => string;
          getBuiltinModule?: (id: string) => Record<string, (...args: unknown[]) => unknown>;
        };
      }
    ).process;
    const fs = proc?.getBuiltinModule?.("node:fs") as
      | { readFileSync: (p: string, enc: string) => string }
      | undefined;
    const path = proc?.getBuiltinModule?.("node:path") as
      | { resolve: (...parts: string[]) => string; join: (...parts: string[]) => string }
      | undefined;
    if (!proc || !fs || !path) {
      throw new Error("Node builtin fs/path required for fixture verification");
    }

    const fixturesDir = path.resolve(proc.cwd(), "../../benchmarks/native/core/fixtures");

    const tsDoc = makeDocument([makePage("page-1", [makeRect("root")], ["root"])]);
    const tsJson = JSON.stringify(tsDoc);
    const fromTs = parseDocumentJson(tsJson);
    expect(fromTs.ok).toBe(true);
    if (fromTs.ok) expect(fromTs.value).toEqual(tsDoc);
    const tsWithNote = JSON.parse(tsJson) as Record<string, unknown> & {
      manifest: Record<string, unknown>;
    };
    tsWithNote.manifest.editor_note = "ignored";
    expect(parseDocumentJson(JSON.stringify(tsWithNote)).ok).toBe(true);
    tsWithNote.manifest.document_id = 5;
    const badId = parseDocumentJson(JSON.stringify(tsWithNote));
    expect(badId.ok).toBe(false);
    if (!badId.ok) expect(badId.error.code).toBe("INVALID_FORMAT");

    for (const name of ["minimal.json", "standard.json", "complex.json"]) {
      const rawJson = fs.readFileSync(path.join(fixturesDir, name), "utf8");
      const direct = parseDocumentJson(rawJson);
      expect(direct.ok).toBe(true);
      if (!direct.ok) continue;
      expect(validateStrict(direct.value).ok).toBe(true);
      const again = parseDocumentJson(toJson(direct.value));
      expect(again.ok).toBe(true);
      if (again.ok) expect(again.value).toEqual(direct.value);
    }

    const rawV0 = fs.readFileSync(path.join(fixturesDir, "legacy_v0.json"), "utf8");
    const migrated = migrateWithBackup(rawV0);
    expect(migrated.ok).toBe(true);
    if (migrated.ok) {
      expect(migrated.value.migrated).toBe(true);
      expect(migrated.value.backup).toBe(rawV0);
      expect(migrated.value.document.manifest.format_version).toBe(FORMAT_VERSION);
      expect(migrated.value.document.manifest.revision).toBe(2);
      expect(migrated.value.document.tokens[0]?.name).toBe("Primary");
      expect(migrated.value.document.manifest.pages[0]?.nodes[0]?.geometry.width).toBe(390);
      expect(migrated.value.document.components[0]?.name).toBe("Badge");
      expect(migrated.value.document.components[0]?.overrides_whitelist).toEqual([]);
      expect(migrated.value.document.components[0]?.nodes[0]?.asset_ref).toBeNull();
      expect(migrated.value.document.components[0]?.nodes[0]?.overrides).toEqual({});
      expect(migrated.value.document.components[0]?.nodes[0]?.geometry.width).toBe(80);
      expect(validateStrict(migrated.value.document).ok).toBe(true);
    }
  });

  it("explicitly repairs unambiguous legacy graphs with reversible backup and rejects unresolvable relations", () => {
    const clean = makeDocument([makePage("page-1", [makeRect("root")], ["root"])]);
    const cleanRes = repairLegacyDocumentWithBackup(toJson(clean));
    expect(cleanRes.ok).toBe(true);
    if (cleanRes.ok) {
      expect(cleanRes.value.repaired).toBe(false);
      expect(cleanRes.value.backup).toBeNull();
      expect(cleanRes.value.actions).toEqual([]);
    }

    // c1 is a page DeleteNode residue or a missing link. c2 is MoveNode-to-root or a missing parent_id.
    // Default refuses. Explicit choices recover the previous draft and keep the original bytes.
    const c1 = makeRect("c1", { parent_id: parseId("root") });
    const c2 = makeRect("c2");
    const root = makeRect("root", { children: [c2.id] });
    const asymmetric = makeDocument([makePage("page-1", [root, c1, c2], ["root"])]);
    expect(validate(asymmetric).ok).toBe(true);
    expect(validateStrict(asymmetric).ok).toBe(false);
    const rawAsym = toJson(asymmetric);
    expect(parseDocumentJson(rawAsym).ok).toBe(false);

    const refused = repairLegacyDocumentWithBackup(rawAsym);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error.code).toBe("LEGACY_GRAPH_DIAGNOSIS");
      expect(refused.error.message).toContain("DeleteNode");
      expect(refused.error.message).toContain("c1");
    }
    expect(fromJson(rawAsym)).toEqual(asymmetric);

    const repaired = repairLegacyDocumentWithBackup(rawAsym, {
      detachedPageNode: "reattach",
      nullParentListing: "adopt_listing",
    });
    expect(repaired.ok).toBe(true);
    if (repaired.ok) {
      expect(repaired.value.repaired).toBe(true);
      expect(repaired.value.backup).toBe(rawAsym);
      expect(repaired.value.document.manifest.revision).toBe(2);
      expect(repaired.value.actions.length).toBe(2);
      expect(validateStrict(repaired.value.document).ok).toBe(true);
      expect(fromJson(repaired.value.backup!)).toEqual(asymmetric);
    }

    // parent_id disagrees with the single children listing: old MoveNode.
    const alt = makeRect("alt", { parent_id: parseId("root") });
    const conflicted = makeRect("conflicted", { parent_id: alt.id });
    const conflictRoot = makeRect("root", { children: [alt.id, conflicted.id] });
    const conflictDoc = makeDocument([makePage("page-1", [conflictRoot, alt, conflicted], ["root"])]);
    expect(validate(conflictDoc).ok).toBe(true);
    const conflictRaw = toJson(conflictDoc);
    expect(parseDocumentJson(conflictRaw).ok).toBe(false);
    const conflictRes = repairLegacyDocumentWithBackup(conflictRaw);
    expect(conflictRes.ok).toBe(true);
    if (conflictRes.ok) {
      expect(conflictRes.value.backup).toBe(conflictRaw);
      const page = conflictRes.value.document.manifest.pages[0]!;
      const repairedRoot = page.nodes.find((node) => node.id.value === "root")!;
      const repairedAlt = page.nodes.find((node) => node.id.value === "alt")!;
      expect(repairedRoot.children.map((id) => id.value)).toEqual(["alt"]);
      expect(repairedAlt.children.map((id) => id.value)).toEqual(["conflicted"]);
      expect(validateStrict(conflictRes.value.document).ok).toBe(true);
    }

    // Orphan is not invented as a root and is not dropped.
    const orphanDoc = makeDocument([
      makePage("page-1", [makeRect("root"), makeRect("orphan")], ["root"]),
    ]);
    const orphanRaw = toJson(orphanDoc);
    const orphanRes = repairLegacyDocumentWithBackup(orphanRaw);
    expect(orphanRes.ok).toBe(false);
    if (!orphanRes.ok) {
      expect(orphanRes.error.code).toBe("LEGACY_GRAPH_DIAGNOSIS");
      expect(orphanRes.error.message).toContain("orphan");
      expect(orphanRes.error.message).toContain("not dropped");
    }
    expect(fromJson(orphanRaw).manifest.pages[0]!.nodes.map((node) => node.id.value)).toContain(
      "orphan"
    );
  });

  it("repairs recorded MoveNode, DeleteNode, and CreateNode graphs without silent loss", () => {
    const proc = (
      globalThis as unknown as {
        process?: {
          cwd: () => string;
          getBuiltinModule?: (id: string) => Record<string, (...args: unknown[]) => unknown>;
        };
      }
    ).process;
    const fs = proc?.getBuiltinModule?.("node:fs") as
      | { readFileSync: (p: string, enc: string) => string }
      | undefined;
    const path = proc?.getBuiltinModule?.("node:path") as
      | { resolve: (...parts: string[]) => string; join: (...parts: string[]) => string }
      | undefined;
    if (!proc || !fs || !path) {
      throw new Error("Node builtin fs/path required for fixture verification");
    }
    const fixturesDir = path.resolve(proc.cwd(), "../../benchmarks/native/core/fixtures");
    const readFixture = (name: string) => fs.readFileSync(path.join(fixturesDir, name), "utf8");

    const createRaw = readFixture("legacy_create_noop.json");
    expect(validate(fromJson(createRaw)).ok).toBe(true);
    expect(parseDocumentJson(createRaw).ok).toBe(true);
    const createRes = repairLegacyDocumentWithBackup(createRaw);
    expect(createRes.ok).toBe(true);
    if (createRes.ok) {
      expect(createRes.value.repaired).toBe(false);
      expect(createRes.value.backup).toBeNull();
      expect(createRes.value.document.manifest.pages[0]!.nodes.map((node) => node.id.value)).toEqual([
        "root",
        "child",
      ]);
    }

    const moveRaw = readFixture("legacy_move_between_parents.json");
    expect(validate(fromJson(moveRaw)).ok).toBe(true);
    expect(parseDocumentJson(moveRaw).ok).toBe(false);
    const moveRes = repairLegacyDocumentWithBackup(moveRaw);
    expect(moveRes.ok).toBe(true);
    if (moveRes.ok) {
      expect(moveRes.value.backup).toBe(moveRaw);
      const page = moveRes.value.document.manifest.pages[0]!;
      expect(page.nodes.find((node) => node.id.value === "root")!.children).toEqual([]);
      expect(page.nodes.find((node) => node.id.value === "new-parent")!.children.map((id) => id.value)).toEqual([
        "child",
      ]);
      expect(page.nodes.find((node) => node.id.value === "child")!.parent_id?.value).toBe("new-parent");
      expect(validateStrict(moveRes.value.document).ok).toBe(true);
      expect(fromJson(moveRes.value.backup!)).toEqual(fromJson(moveRaw));
    }

    const toRootRaw = readFixture("legacy_move_to_root.json");
    expect(validate(fromJson(toRootRaw)).ok).toBe(true);
    expect(parseDocumentJson(toRootRaw).ok).toBe(false);
    const toRootRefused = repairLegacyDocumentWithBackup(toRootRaw);
    expect(toRootRefused.ok).toBe(false);
    if (!toRootRefused.ok) {
      expect(toRootRefused.error.code).toBe("LEGACY_GRAPH_DIAGNOSIS");
      expect(toRootRefused.error.message).toContain("promote_to_root");
      expect(toRootRefused.error.message).toContain("adopt_listing");
    }
    expect(fromJson(toRootRaw).manifest.pages[0]!.nodes.find((node) => node.id.value === "child")!.parent_id).toBeNull();
    const promoted = repairLegacyDocumentWithBackup(toRootRaw, { nullParentListing: "promote_to_root" });
    expect(promoted.ok).toBe(true);
    if (promoted.ok) {
      expect(promoted.value.backup).toBe(toRootRaw);
      const page = promoted.value.document.manifest.pages[0]!;
      expect(page.nodes.find((node) => node.id.value === "root")!.children).toEqual([]);
      expect(page.ordered_root_ids.map((id) => id.value)).toContain("child");
      expect(validateStrict(promoted.value.document).ok).toBe(true);
    }
    const adopted = repairLegacyDocumentWithBackup(toRootRaw, { nullParentListing: "adopt_listing" });
    expect(adopted.ok).toBe(true);
    if (adopted.ok) {
      expect(adopted.value.backup).toBe(toRootRaw);
      const page = adopted.value.document.manifest.pages[0]!;
      expect(page.nodes.find((node) => node.id.value === "child")!.parent_id?.value).toBe("root");
      expect(page.nodes.find((node) => node.id.value === "root")!.children.map((id) => id.value)).toEqual([
        "child",
      ]);
      expect(validateStrict(adopted.value.document).ok).toBe(true);
    }

    const deleteRaw = readFixture("legacy_delete_child.json");
    expect(validate(fromJson(deleteRaw)).ok).toBe(true);
    expect(parseDocumentJson(deleteRaw).ok).toBe(false);
    const deleteRefused = repairLegacyDocumentWithBackup(deleteRaw);
    expect(deleteRefused.ok).toBe(false);
    if (!deleteRefused.ok) {
      expect(deleteRefused.error.code).toBe("LEGACY_GRAPH_DIAGNOSIS");
      expect(deleteRefused.error.message).toContain("DeleteNode");
      expect(deleteRefused.error.message).toContain("bytes");
    }
    expect(fromJson(deleteRaw).manifest.pages[0]!.nodes.map((node) => node.id.value)).toContain("child");
    const dropped = repairLegacyDocumentWithBackup(deleteRaw, { detachedPageNode: "drop" });
    expect(dropped.ok).toBe(true);
    if (dropped.ok) {
      expect(dropped.value.backup).toBe(deleteRaw);
      expect(dropped.value.document.manifest.pages[0]!.nodes.map((node) => node.id.value)).not.toContain(
        "child"
      );
      expect(fromJson(dropped.value.backup!).manifest.pages[0]!.nodes.map((node) => node.id.value)).toContain(
        "child"
      );
      expect(validateStrict(dropped.value.document).ok).toBe(true);
    }
    const reattached = repairLegacyDocumentWithBackup(deleteRaw, { detachedPageNode: "reattach" });
    expect(reattached.ok).toBe(true);
    if (reattached.ok) {
      expect(reattached.value.backup).toBe(deleteRaw);
      expect(
        reattached.value.document.manifest.pages[0]!.nodes.find((node) => node.id.value === "root")!.children.map(
          (id) => id.value
        )
      ).toEqual(["child"]);
      expect(validateStrict(reattached.value.document).ok).toBe(true);
    }

    // DeleteNode(parent) left the child listed with parent_id null. Drop alone must keep those bytes.
    const oldParent = makeRect("old-parent", {
      parent_id: parseId("root"),
      children: [parseId("kept-child")],
    });
    const keptChild = makeRect("kept-child");
    const subtree = makeDocument([
      makePage("page-1", [makeRect("root"), oldParent, keptChild], ["root"]),
    ]);
    expect(validate(subtree).ok).toBe(true);
    const subtreeRaw = toJson(subtree);
    const dropOnly = repairLegacyDocumentWithBackup(subtreeRaw, { detachedPageNode: "drop" });
    expect(dropOnly.ok).toBe(false);
    expect(fromJson(subtreeRaw).manifest.pages[0]!.nodes.map((node) => node.id.value)).toContain(
      "kept-child"
    );
    const kept = repairLegacyDocumentWithBackup(subtreeRaw, {
      detachedPageNode: "drop",
      nullParentListing: "promote_to_root",
    });
    expect(kept.ok).toBe(true);
    if (kept.ok) {
      expect(kept.value.backup).toBe(subtreeRaw);
      const ids = kept.value.document.manifest.pages[0]!.nodes.map((node) => node.id.value);
      expect(ids).not.toContain("old-parent");
      expect(kept.value.document.manifest.pages[0]!.ordered_root_ids.map((id) => id.value)).toContain(
        "kept-child"
      );
      expect(fromJson(kept.value.backup!).manifest.pages[0]!.nodes.map((node) => node.id.value)).toContain(
        "kept-child"
      );
      expect(validateStrict(kept.value.document).ok).toBe(true);
    }

    // MoveNode from a root left the id in ordered_root_ids. Old validate rejected a saved root
    // with parent_id; the write itself is repaired and strict parse stays closed.
    const movedRoot = makeRect("moved-root", { parent_id: parseId("root") });
    const fromRoot = makeDocument([
      makePage("page-1", [makeRect("root"), movedRoot], ["root", "moved-root"]),
    ]);
    expect(validate(fromRoot).ok).toBe(false);
    const fromRootRaw = toJson(fromRoot);
    expect(parseDocumentJson(fromRootRaw).ok).toBe(false);
    const fromRootRes = repairLegacyDocumentWithBackup(fromRootRaw);
    expect(fromRootRes.ok).toBe(true);
    if (fromRootRes.ok) {
      expect(fromRootRes.value.backup).toBe(fromRootRaw);
      const page = fromRootRes.value.document.manifest.pages[0]!;
      expect(page.ordered_root_ids.map((id) => id.value)).not.toContain("moved-root");
      expect(page.nodes.find((node) => node.id.value === "root")!.children.map((id) => id.value)).toEqual([
        "moved-root",
      ]);
      expect(validateStrict(fromRootRes.value.document).ok).toBe(true);
    }

    // Component DeleteNode removed the node. A node that is still present is a missing link.
    const componentDoc = makeDocument([makePage("page-1", [makeRect("root")], ["root"])]);
    componentDoc.components.push({
      id: parseId("comp-1"),
      name: "Badge",
      root_node_id: parseId("comp-root"),
      nodes: [makeRect("comp-root"), makeRect("comp-child", { parent_id: parseId("comp-root") })],
      overrides_whitelist: [],
    });
    const componentRes = repairLegacyDocumentWithBackup(toJson(componentDoc));
    expect(componentRes.ok).toBe(true);
    if (componentRes.ok) {
      expect(componentRes.value.repaired).toBe(true);
      const compRoot = componentRes.value.document.components[0]!.nodes.find(
        (node) => node.id.value === "comp-root"
      )!;
      expect(compRoot.children.map((id) => id.value)).toEqual(["comp-child"]);
      expect(validateStrict(componentRes.value.document).ok).toBe(true);
    }
  });

  it("roundtrips Rust/TS wire format for wrap and grid, preserves legacy row/column, and enforces bounds", () => {
    const legacyRow = fromJson(
      toJson(
        makeDocument([
          makePage(
            "p",
            [
              makeRect("root", {
                layout: {
                  kind: "row",
                  gap: 6,
                  padding: { top: 2, right: 4, bottom: 2, left: 4 },
                  align: "center",
                },
              }),
            ],
            ["root"]
          ),
        ])
      )
    );
    expect(legacyRow.manifest.pages[0]!.nodes[0]!.layout).toEqual({
      kind: "row",
      gap: 6,
      padding: { top: 2, right: 4, bottom: 2, left: 4 },
      align: "center",
    });

    const wrapNode = makeRect("wrap-node", {
      kind: "frame",
      layout: {
        kind: "wrap",
        gap: 12,
        row_gap: 8,
        padding: { top: 4, right: 6, bottom: 4, left: 6 },
        align: "center",
      },
    });
    const gridNode = makeRect("grid-node", {
      kind: "frame",
      layout: {
        kind: "grid",
        columns: 4,
        gap: 16,
        row_gap: 10,
        padding: { top: 8, right: 8, bottom: 8, left: 8 },
        align: "justify",
      },
    });
    const doc = makeDocument([makePage("p", [wrapNode, gridNode], ["wrap-node", "grid-node"])]);
    expect(validateStrict(doc).ok).toBe(true);

    const wire = toJson(doc);
    const wireObj = JSON.parse(wire) as {
      manifest: { pages: Array<{ nodes: Array<{ layout: Record<string, unknown> }> }> };
    };
    expect(wireObj.manifest.pages[0]!.nodes[0]!.layout).toEqual({
      wrap: {
        gap: 12,
        row_gap: 8,
        padding: { top: 4, right: 6, bottom: 4, left: 6 },
        align: "center",
      },
    });
    expect(wireObj.manifest.pages[0]!.nodes[1]!.layout).toEqual({
      grid: {
        columns: 4,
        gap: 16,
        row_gap: 10,
        padding: { top: 8, right: 8, bottom: 8, left: 8 },
        align: "justify",
      },
    });

    const parsed = parseDocumentJson(wire);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.manifest.pages[0]!.nodes[0]!.layout).toEqual(wrapNode.layout);
      expect(parsed.value.manifest.pages[0]!.nodes[1]!.layout).toEqual(gridNode.layout);
    }

    // Invalid columns (0, 13, non-integer) and negative row_gap must fail validation
    for (const badColumns of [0, 13, 2.5]) {
      const badGrid = makeRect("bad-grid", {
        layout: {
          kind: "grid",
          columns: badColumns,
          gap: 8,
          row_gap: 8,
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          align: "start",
        },
      });
      const res = validate(makeDocument([makePage("p", [badGrid], ["bad-grid"])]));
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe("INVALID_DIMENSION");
    }

    const badWrap = makeRect("bad-wrap", {
      layout: {
        kind: "wrap",
        gap: 8,
        row_gap: -1001,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        align: "start",
      },
    });
    const badWrapRes = validate(makeDocument([makePage("p", [badWrap], ["bad-wrap"])]));
    expect(badWrapRes.ok).toBe(false);
  });
});
