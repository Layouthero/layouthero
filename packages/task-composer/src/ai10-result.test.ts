// AI10 — a result against the brief, on real documents changed by real operations, and requests that go
// against a mandatory requirement other than a call to action.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, addRequirement, addScreenForRequirement, createEmptyBrief, linkScreenFrame, parseId, type BriefDocument, type Document, type Node } from "@layouthero/core";
import { checkRequestAgainstBrief, checkResultAgainstBrief, createDecisionMemory, keepBriefCompliant } from "./index";

const node = (id: string, parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const text = (id: string, characters: string, font_size = 16) => node(id, "home", { kind: "text", text: { characters, font_size, font_id: "inter-regular-4.0" } });
const makeDocument = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    breakpoints: [{ id: parseId("phone"), name: "Telefon", min_width: 0, max_width: 600 }],
    pages: [{
      id: parseId("page"), name: "P", ordered_root_ids: [parseId("home"), parseId("other")],
      nodes: [
        node("home", null, { children: ["buy", "phone-number", "legal"].map(parseId) }),
        node("buy", "home", { name: "Kup teraz", semantic_role: "button", paint: { kind: "solid", r: 0, g: 85, b: 170, a: 255 } }),
        text("phone-number", "Zadzwoń: 555 0100"), text("legal", "Regulamin", 14), node("other", null),
      ],
    }],
  },
  tokens: [],
  components: [],
});
function change(edit: (nodes: Map<string, Node>) => void): Document {
  const document = structuredClone(makeDocument());
  edit(new Map(document.manifest.pages[0]!.nodes.map((entry) => [entry.id.value, entry])));
  return document;
}
const must = (title: string, acceptance: string, brief = createEmptyBrief("b")) => addRequirement(brief, { id: "req-1", title, priority: "must", acceptance });
const check = (brief: BriefDocument, after: Document) => checkResultAgainstBrief({ brief, before: makeDocument(), after }).map(({ kind, subject, width, requirement }) => [requirement.id, kind, subject, ...(width ? [width] : [])]);

describe("AI10 — result against the brief", () => {
  it.each<[string, BriefDocument, (nodes: Map<string, Node>) => void, unknown[]]>([
    ["the last button is hidden", must("Zakup", "Widoczny przycisk zakupu"), (n) => void (n.get("buy")!.visible = false), ["req-1", "CTA_LOST", "Zakup"]],
    ["a quoted text disappears", must("Kontakt", "Strona pokazuje „555 0100”"), (n) => void (n.get("phone-number")!.text!.characters = "Napisz"), ["req-1", "CONTENT_LOST", "555 0100"]],
    ["the brand colour is gone", must("Marka", "Kolor #0055AA"), (n) => void (n.get("buy")!.paint = { kind: "none" }), ["req-1", "COLOUR_LOST", "#0055aa"]],
    ["a text gets too small", must("Czytelność", "Tekst ma co najmniej 16 px"), (n) => void (n.get("phone-number")!.text!.font_size = 12), ["req-1", "TEXT_TOO_SMALL", "phone-number: 12 < 16"]],
    ["it is lost only on the phone", must("Zakup", "Widoczny przycisk zakupu"), (n) => void (n.get("buy")!.width_overrides = [{ range_ids: [parseId("phone")], set: { visible: false } }]), ["req-1", "CTA_LOST", "Zakup", "Telefon"]],
  ])("%s", (_name, brief, edit, expected) => {
    expect(check(brief, change(edit))).toEqual([expected]);
    expect(check(brief, makeDocument())).toEqual([]);
  });

  it("names a linked screen that disappears", () => {
    const withScreen = addScreenForRequirement(must("Start", "Jest ekran startowy"), "req-1", { states: [{ key: "default", name: "Domyślny", critical: true, required: true }] });
    withScreen.screens[0]!.name = "Ekran startowy";
    const brief = linkScreenFrame(withScreen, withScreen.screens[0]!.id, "home");
    expect(check(brief, change((n) => void (n.get("home")!.visible = false)))).toContainEqual(["req-1", "SCREEN_LOST", "Ekran startowy"]);
  });

  it("blames no change for what was missing before, and only for mandatory requirements", () => {
    const small = must("Czytelność", "Tekst ma co najmniej 16 px");
    expect(check(small, change((n) => void (n.get("legal")!.text!.font_size = 13)))).toEqual([]);
    const should = addRequirement(createEmptyBrief("b"), { title: "Zakup", priority: "should", acceptance: "Widoczny przycisk" });
    expect(check(should, change((n) => void (n.get("buy")!.visible = false)))).toEqual([]);
  });

  it("the compliant variant keeps the other changes", () => {
    const brief = must("Zakup", "Widoczny przycisk zakupu");
    const edits: Record<string, (n: Map<string, Node>) => void> = { hideButton: (n) => void (n.get("buy")!.visible = false), hideLegal: (n) => void (n.get("legal")!.visible = false) };
    const preview = (names: string[]) => change((nodes) => names.forEach((name) => edits[name]!(nodes)));
    const conflicts = (after: Document) => checkResultAgainstBrief({ brief, before: makeDocument(), after });
    expect(keepBriefCompliant(["hideButton", "hideLegal"], preview, conflicts)).toEqual(["hideLegal"]);
    expect(keepBriefCompliant(["hideButton"], preview, conflicts)).toBeNull();
  });
});

describe("AI10 — request against a mandatory requirement", () => {
  const brief = must("Numer telefonu", "Strona pokazuje „555 0100”");
  const ask = (request: string, target = brief) => checkRequestAgainstBrief({ request, brief: target, document: makeDocument(), decisions: createDecisionMemory(), document_id: "doc", enforce_must: true });

  it("names the requirement and keeps the rest of the command", () => {
    const result = ask("Usuń numer telefonu i powiększ nagłówek.");
    expect(result).toMatchObject({ conflict: true, generation_allowed: false, requirement: { id: "req-1" }, compliant_variant: { remaining_request: "powiększ nagłówek." }, operations: [] });
  });

  it.each(["Usuń cień z numeru telefonu", "Nie usuwaj: numer telefonu", "Powiększ numer telefonu", "Remove the shadow from the 555 0100 text", "Usuń tło"])("lets “%s” through", (request) => {
    expect(ask(request).conflict).toBe(false);
  });
});
