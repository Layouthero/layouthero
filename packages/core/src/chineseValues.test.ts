// V5-E03 (0.3.11): a Chinese value stands where `ja` and `ko` stand, and travels as they do.
import { describe, expect, it } from "vitest";
import {
  DocumentStore, FORMAT_VERSION, PINNED_FONT_ID, fromJson, lettersSay, operationsWithCjkSwitch, parseId, planClipboardPaste, serializeClipboard,
  textLanguageOfTag, toJson, type Document, type Node, type Operation,
} from "./index";

const node = (id: string, kind: Node["kind"], parent: string | null, more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
});
const words = (characters: string) => ({ characters, font_size: 16, font_id: PINNED_FONT_ID });

function design(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-zh"), project_id: parseId("proj-zh"), title: "Chinese",
      created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z", active_branch: null, revision: 1,
      pages: [{
        id: parseId("page-1"), name: "Page 1", ordered_root_ids: [parseId("title"), parseId("use")],
        nodes: [node("title", "text", null, { text: words("汉字") }), node("use", "instance", null, { component_ref: parseId("card") })],
      }],
    },
    tokens: [],
    components: [{
      id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: ["label.text.language"],
      nodes: [{ ...node("root", "frame", null), children: [parseId("label")] }, node("label", "text", "root", { text: words("漢字") })],
    }],
  };
}

function after(document: Document, ...operations: Operation[]): Document {
  const store = new DocumentStore({ document });
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!applied.ok) throw new Error(applied.error.message);
  return store.getDocument();
}
const page = (document: Document, id: string) => document.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const label = (document: Document) => document.components[0]!.nodes.find((item) => item.id.value === "label")!;
const set = (id: string, language: "zh-Hans" | "zh-Hant", document = design()): Operation =>
  ({ kind: "UpdateNode", id: parseId(id), patch: { text: { ...page(document, id).text!, language } } });

describe.each(["zh-Hans", "zh-Hant"] as const)("%s in a project", (tag) => {
  const override = (): Operation => ({ kind: "UpdateNode", id: parseId("use"), patch: { overrides: { "label.text.language": tag } } });

  it("is the default, the language of a text and of an instance, and is read back as written", () => {
    const made = after(design(), { kind: "SetFallbackFonts", cjk: tag }, set("title", tag), override());
    const read = fromJson(toJson(made));
    expect(read.script_fonts).toEqual({ cjk: tag });
    expect(page(read, "title").text!.language).toBe(tag);
    expect(page(read, "use").overrides).toEqual({ "label.text.language": tag });
  });

  it("is pushed to the component", () => {
    const pushed = after(after(design(), override()), { kind: "PushOverrides", instance_id: parseId("use"), confirm: true });
    expect(label(pushed).text!.language).toBe(tag);
    expect(page(pushed, "use").overrides).toEqual({});
  });

  it("stays in a published release of the library", () => {
    const made = after(design(), { kind: "UpdateNode", id: parseId("use"), patch: { overrides: { "label.text.language": tag } } },
      { kind: "PushOverrides", instance_id: parseId("use"), confirm: true }, { kind: "PublishLibraryRelease", version: "1.0.0" });
    const release = fromJson(toJson(made)).library!.releases[0]!;
    expect(release.components[0]!.nodes.find((item) => item.id.value === "label")!.text!.language).toBe(tag);
  });

  it("is copied into another project with the text and the instance", () => {
    const source = after(design(), set("title", tag), override());
    const target: Document = { ...design(), components: [], manifest: { ...design().manifest, pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }] } };
    const plan = planClipboardPaste({ document: target, pageId: "page-1", payload: serializeClipboard(source, "page-1", ["title", "use"]) });
    if (!plan.ok) throw new Error(plan.message);
    const pasted = after(target, ...plan.operations);
    const [title, use] = plan.root_ids.map((id) => page(pasted, id.value));
    expect(title!.text!.language).toBe(tag);
    // The component of the other project has layers with ids of its own.
    const copied = pasted.components[0]!.nodes.find((item) => item.name === "label")!.id.value;
    expect(use!.overrides).toEqual({ [`${copied}.text.language`]: tag });
  });
});

describe("a tag from outside", () => {
  it("is read as one of the four languages and never written as it was", () => {
    for (const [tag, read] of [
      ["zh", "zh-Hans"], ["zh-CN", "zh-Hans"], ["zh-SG", "zh-Hans"], ["zh_cn", "zh-Hans"], ["zh-Hans-HK", "zh-Hans"],
      ["zh-TW", "zh-Hant"], ["zh-HK", "zh-Hant"], ["zh-MO", "zh-Hant"], ["zh-Hant", "zh-Hant"], ["zh-hant-CN", "zh-Hant"],
      ["ja-JP", "ja"], ["ko", "ko"], ["en-US", undefined], ["", undefined],
    ] as const) expect(textLanguageOfTag(tag), tag).toBe(read);
  });

  it("chooses the language of the first Han letters a person types", () => {
    const retype: Operation = { kind: "UpdateNode", id: parseId("title"), patch: { text: words("中文") } };
    const plain: Document = { ...design(), components: [], manifest: { ...design().manifest, pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [node("title", "text", null, { text: words("x") })], ordered_root_ids: [parseId("title")] }] } };
    for (const [browser, cjk] of [[["en", "zh-CN"], "zh-Hans"], [["zh-TW"], "zh-Hant"], [["zh-HK", "ja"], "zh-Hant"]] as const)
      expect(operationsWithCjkSwitch(plain, [retype], browser).at(-1), browser.join()).toEqual({ kind: "SetFallbackFonts", cjk });
  });
});

describe("what the letters of a text say about its language", () => {
  it("is said by kana, Hangul and bopomofo", () => {
    expect(lettersSay("漢字かな")).toEqual({ says: ["ja"] });
    expect(lettersSay("한글 漢")).toEqual({ says: ["ko"] });
    expect(lettersSay("ㄓㄨˋ 音")).toEqual({ says: ["zh-Hant"] });
    expect(lettersSay("かな 한글")).toEqual({ says: ["ja", "ko"] });
  });

  it("leans by the letters only one Chinese writes, and nothing says it otherwise", () => {
    // Letters Japanese does not write either: they also speak against it.
    expect(lettersSay("这是中文")).toEqual({ form: "zh-Hans", own: true });
    expect(lettersSay("說麵")).toEqual({ form: "zh-Hant", own: true });
    // Japanese writes these too.
    expect(lettersSay("学校")).toEqual({ form: "zh-Hans" });
    expect(lettersSay("這個網頁")).toEqual({ form: "zh-Hant" });
    // Shared by both, or both at once: nothing.
    expect(lettersSay("直骨海角后里台")).toEqual({});
    expect(lettersSay("这這")).toEqual({});
    expect(lettersSay("Tea")).toEqual({});
  });

  it("takes a few kana or Hangul beside Chinese letters for a Chinese text", () => {
    expect(lettersSay("这是我们の家")).toEqual({ form: "zh-Hans", own: true });
    expect(lettersSay("鲜の味，서울和这里")).toEqual({ form: "zh-Hans", own: true });
    // As many kana as Chinese letters is Japanese or Korean again.
    expect(lettersSay("这のは")).toEqual({ says: ["ja"] });
  });

  it("switches Chinese on with letters only one Chinese writes, whatever the browser, and never on Japanese ones", () => {
    const plain: Document = { ...design(), components: [], manifest: { ...design().manifest, pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [node("title", "text", null, { text: words("x") })], ordered_root_ids: [parseId("title")] }] } };
    const chosen = (characters: string, ...browser: string[]) => {
      const added = operationsWithCjkSwitch(plain, [{ kind: "UpdateNode", id: parseId("title"), patch: { text: words(characters) } }], browser);
      return added.length === 2 ? (added[1] as { cjk: string }).cjk : null;
    };
    expect(chosen("这是中文", "en")).toBe("zh-Hans");
    expect(chosen("这是中文", "ja")).toBe("zh-Hans");
    expect(chosen("說麵", "en")).toBe("zh-Hant");
    expect(chosen("ㄓㄨˋ", "en")).toBe("zh-Hant");
    expect(chosen("学校", "ja")).toBe("ja");
    expect(chosen("学校", "en")).toBeNull();
    expect(chosen("学校", "zh-TW")).toBe("zh-Hans");
    expect(chosen("這個", "zh-CN")).toBe("zh-Hant");
    expect(chosen("直角", "zh-HK")).toBe("zh-Hant");
  });
});
