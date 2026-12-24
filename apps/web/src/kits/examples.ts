// The examples shown first on the New project screen (P2-B-03): a landing page, an
// operations dashboard, a phone app with linked screens and one screen for the first exercise. They are plain documents made of
// frames, auto layout, tokens and one button component, so every layer can be changed. The texts
// and the names of the layers are in the language of the app at the moment the copy is made.
import {
  FORMAT_VERSION,
  MAX_COORDINATE,
  interFace,
  type Component,
  type Document,
  type Layout,
  type Node,
  type Page,
  type SizeMode,
  type TextAlign,
  type Token,
  type WidthOverrideSet,
} from "@layouthero/core";
import type { Locale } from "../i18n/index.ts";
import { POTTERY_BOWL, POTTERY_HERO, POTTERY_MUG, POTTERY_VASE, TRAIL_FOREST, TRAIL_VALLEY } from "./exampleArt.ts";

export type ExampleId = "example-landing" | "example-dashboard" | "example-mobile" | "example-first";

export interface ExamplePicture {
  sha256: string;
  mimeType: "image/svg+xml";
  width: number;
  height: number;
  license: string;
  source: string;
  svg: string;
}

const picture = (sha256: string, width: number, height: number, svg: string): ExamplePicture => ({
  sha256,
  mimeType: "image/svg+xml",
  width,
  height,
  license: "CC0-1.0",
  source: "LayoutHero (original drawing)",
  svg,
});

const HERO = picture("3d7f461636af3b553fbab3274aa1a2988533d5cdfe88cd4f021996701197f3c4", 640, 600, POTTERY_HERO);
const BOWL = picture("bc2f5d922cee66ed771b4976e093d74e023ffc220863c447b94621335d5922ad", 384, 260, POTTERY_BOWL);
const MUG = picture("cb7568e1925d61877b4826eb07467ba3b0060aff39bf79f71e0c1e38a1f2ed10", 384, 260, POTTERY_MUG);
const VASE = picture("55d1c3e9a495fe80a625b5e72a1747fd2c407df50b4a2b2f2c8ba4545b8764b4", 384, 260, POTTERY_VASE);
const VALLEY = picture("c0323e1e464de471333e3beee340949904747ea8fb702fe5ed8519c30934b175", 342, 220, TRAIL_VALLEY);
const FOREST = picture("299fc118cefcf207885c334600721f5b4a4007986cf6828b2d1db70c1fc7b949", 342, 220, TRAIL_FOREST);

export const EXAMPLE_PICTURES: Record<ExampleId, readonly ExamplePicture[]> = {
  "example-landing": [HERO, BOWL, MUG, VASE],
  "example-dashboard": [],
  "example-mobile": [VALLEY, FOREST],
  "example-first": [VASE],
};

type Rgb = { r: number; g: number; b: number; a: number };
type Palette = Record<string, readonly [name: string, hex: string]>;
type Size = number | "fill" | "hug";

const rgb = (hex: string): Rgb => ({
  r: parseInt(hex.slice(1, 3), 16),
  g: parseInt(hex.slice(3, 5), 16),
  b: parseInt(hex.slice(5, 7), 16),
  a: 255,
});

/** What a layer has only at some widths of its screen; the ranges are in `document` of the studio. */
type AtWidths = Partial<Record<"phone" | "tablet" | "wide", WidthOverrideSet>>;

interface Look {
  x?: number;
  y?: number;
  w?: Size;
  h?: Size;
  /** Name of a colour of the palette; the layer is bound to its token. */
  fill?: string;
  radius?: number;
  stroke?: string;
  /** A picture that fills its place does not grow wider than this. */
  maxWidth?: number;
  hidden?: boolean;
  at?: AtWidths;
}

interface FrameLook extends Look {
  layout?: "row" | "column";
  gap?: number;
  /** One number, [top and bottom, left and right] or [top, right, bottom, left]. */
  pad?: number | readonly [number, number] | readonly [number, number, number, number];
  align?: "start" | "center" | "end";
}

interface TextLook extends Look {
  size?: number;
  line?: number;
  align?: TextAlign;
  role?: string;
  /** A heading is 600, other text 400. */
  weight?: number;
}

/** One layer with its children, before ids and parents are given. */
interface Draft {
  node: Omit<Node, "id" | "parent_id" | "children">;
  children: Draft[];
  key?: string;
}

/** Small helpers that write a page as a tree, with the colours of one palette. */
function studio(prefix: string, palette: Palette, t: (pl: string, en: string) => string) {
  // What the inspector shows for a button: in the language of the example, like the names of its layers.
  const LABEL = t("napis", "label");
  const TONE = t("rodzaj", "tone");
  const tones = { primary: t("główny", "primary"), quiet: t("spokojny", "quiet") };
  const tokenId = (color: string) => `${prefix}-color-${color}`;
  const base = (name: string, kind: Node["kind"], look: Look, width: number, height: number): Draft["node"] => {
    const mode = (size: Size | undefined): SizeMode => (typeof size === "number" ? "fixed" : (size ?? "hug"));
    const solid = look.fill ? rgb(palette[look.fill]![1]) : null;
    return {
      kind,
      name,
      visible: !look.hidden,
      locked: false,
      geometry: {
        x: look.x ?? 0,
        y: look.y ?? 0,
        width: typeof look.w === "number" ? look.w : width,
        height: typeof look.h === "number" ? look.h : height,
        rotation: 0,
      },
      layout: { kind: "none" },
      size_mode: [mode(look.w), mode(look.h)],
      min: [0, 0],
      max: [look.maxWidth ?? MAX_COORDINATE, MAX_COORDINATE],
      ...(look.at ? { width_overrides: Object.entries(look.at).map(([range, set]) => ({ range_ids: [{ value: `${prefix}-${range}` }], set })) } : {}),
      paint: solid ? { kind: "solid", ...solid } : { kind: "none" },
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: null,
      ...(look.fill ? { token_bindings: { fill: { value: tokenId(look.fill) } } } : {}),
      ...(look.radius || look.stroke
        ? {
            surface: {
              ...(look.radius
                ? { corners: { radii: [look.radius, look.radius, look.radius, look.radius] as [number, number, number, number], smooth: 0, proportion_lock: true } }
                : {}),
              ...(look.stroke
                ? {
                    strokes: [
                      { id: "stroke-1", visible: true, thickness: 1, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: rgb(palette[look.stroke]![1]) },
                    ],
                  }
                : {}),
            },
          }
        : {}),
    };
  };
  const layoutOf = ({ layout, gap = 0, pad = 0, align = "start" }: FrameLook): Layout => {
    if (!layout) return { kind: "none" };
    const [top, right, bottom, left] = typeof pad === "number" ? [pad, pad, pad, pad] : pad.length === 2 ? [pad[0], pad[1], pad[0], pad[1]] : pad;
    return { kind: layout, gap, padding: { top, right, bottom, left }, align };
  };

  const frame = (name: string, look: FrameLook, children: Draft[] = [], key?: string): Draft => ({
    node: { ...base(name, "frame", look, 100, 40), layout: layoutOf(look) },
    children,
    key,
  });
  const shape = (name: string, look: Look, kind: "rect" | "ellipse" = "rect"): Draft => ({ node: base(name, kind, look, 24, 24), children: [] });
  const image = (name: string, asset: ExamplePicture, look: Look): Draft => ({
    node: { ...base(name, "image", look, asset.width, asset.height), asset_ref: asset.sha256 },
    children: [],
  });
  const text = (name: string, characters: string, look: TextLook = {}): Draft => {
    const size = look.size ?? 16;
    const line = look.line ?? Math.round(size * 1.5);
    return {
      node: {
        ...base(name, "text", { fill: "ink", ...look }, Math.ceil(characters.length * size * 0.56), line * characters.split("\n").length),
        semantic_role: look.role ?? null,
        text: { font_id: interFace(look.weight ?? (look.role === "heading" ? 600 : 400)).id, characters, font_size: size, line_height: line, align: look.align ?? "left" },
      },
      children: [],
    };
  };
  const button = (name: string, label: string, look: { w: number; tone?: "primary" | "quiet"; at?: AtWidths }, key?: string): Draft => ({
    node: {
      ...base(name, "instance", { w: look.w, h: 48, at: look.at }, 160, 48),
      component_ref: { value: `${prefix}-button` },
      variant: { [TONE]: tones[look.tone ?? "primary"] },
      overrides: { [LABEL]: label },
    },
    children: [],
    key,
  });

  /** The button all screens share; the quiet variant changes its colour. */
  const buttonComponent = (name: string, label: string, quiet: string): Component => {
    const id = `${prefix}-button`;
    const part = (draft: Draft, suffix: string, parent: string | null, children: string[]): Node => ({
      ...draft.node,
      id: { value: `${id}-${suffix}` },
      parent_id: parent ? { value: `${id}-${parent}` } : null,
      children: children.map((child) => ({ value: `${id}-${child}` })),
    });
    return {
      id: { value: id },
      name,
      root_node_id: { value: `${id}-root` },
      nodes: [
        part(frame(name, { w: 160, h: 48, layout: "row", pad: [12, 20], align: "center", fill: "accent", radius: 10 }), "root", null, ["label"]),
        part(text(label, label, { w: "fill", h: 24, fill: "onAccent", align: "center", weight: 500 }), "label", "root", []),
      ],
      overrides_whitelist: ["paint"],
      properties: [{ name: LABEL, type: "text", default: label, target: `${id}-label.text.characters` }],
      variant_axes: [{ name: TONE, values: [tones.primary, tones.quiet], default_value: tones.primary }],
      variants: [
        { combination: { [TONE]: tones.primary }, properties: {} },
        { combination: { [TONE]: tones.quiet }, properties: { paint: { kind: "solid", ...rgb(palette[quiet]![1]) } } },
      ],
    };
  };

  const tokens = (): Token[] =>
    Object.entries(palette).map(([color, [name, hex]]) => ({
      id: { value: tokenId(color) },
      name,
      kind: { kind: "color" },
      alias: null,
      value: rgb(hex),
    }));

  /** Gives ids and parents; a key becomes a stable id, so links between screens can point at it. */
  const page = (name: string, roots: Draft[]): Page => {
    const nodes: Node[] = [];
    let count = 0;
    const add = (draft: Draft, parent: string | null): string => {
      const id = `${prefix}-${draft.key ?? `n${(count += 1)}`}`;
      const node: Node = { ...draft.node, id: { value: id }, parent_id: parent ? { value: parent } : null, children: [] };
      nodes.push(node);
      node.children = draft.children.map((child) => ({ value: add(child, id) }));
      return id;
    };
    return { id: { value: `${prefix}-page` }, name, ordered_root_ids: roots.map((root) => ({ value: add(root, null) })), nodes };
  };

  /** Layout values for one width: like the look of a frame, but only the layout. */
  const layoutAt = (look: Pick<FrameLook, "layout" | "gap" | "pad" | "align">): Layout => layoutOf(look);

  /** `responsive`: the screens change their layout on a phone, on a tablet and on a wide window. */
  const document = (title: string, only: Page, component: Component, responsive = false): Document => ({
    manifest: {
      ...(responsive
        ? {
            breakpoints: [
              { id: { value: `${prefix}-phone` }, name: t("Telefon", "Phone"), min_width: 0, max_width: 640 },
              { id: { value: `${prefix}-tablet` }, name: "Tablet", min_width: 640, max_width: 1200 },
              { id: { value: `${prefix}-wide` }, name: t("Szerokie okno", "Wide window"), min_width: 1400, max_width: null },
            ],
          }
        : {}),
      active_branch: null,
      format_version: FORMAT_VERSION,
      document_id: { value: `${prefix}-doc` },
      project_id: { value: `${prefix}-proj` },
      title,
      created_at: "2026-12-22T12:00:00.000Z",
      updated_at: "2026-12-22T12:00:00.000Z",
      artwork_theme: "light",
      pages: [only],
      revision: 1,
    },
    tokens: tokens(),
    components: [component],
  });

  return { frame, shape, image, text, button, buttonComponent, page, document, layoutAt };
}

/** A pottery studio: one page for a wide screen and the same page for a phone. */
function landing(t: (pl: string, en: string) => string): Document {
  const s = studio("landing", {
    paper: [t("tło/strona", "surface/page"), "#FBF6EE"],
    card: [t("tło/karta", "surface/card"), "#FFFFFF"],
    ink: [t("tekst/główny", "text/main"), "#2B211C"],
    muted: [t("tekst/dodatkowy", "text/secondary"), "#6A5A50"],
    accent: [t("akcent/terakota", "accent/terracotta"), "#A3441F"],
    onAccent: [t("tekst/na akcencie", "text/on accent"), "#FFFFFF"],
    line: [t("linia/delikatna", "line/soft"), "#E6D9C8"],
    pine: [t("akcent/sosna", "accent/pine"), "#35524A"],
  }, t);
  const nav = [t("Kolekcja", "Collection"), t("Warsztaty", "Workshops"), t("O pracowni", "About")];
  const goods = [
    { name: t("Miska Mech", "Moss bowl"), price: t("129 zł", "€32"), note: t("Kamionka, 18 cm", "Stoneware, 18 cm"), art: BOWL },
    { name: t("Kubek Ceglasty", "Brick mug"), price: t("79 zł", "€19"), note: t("Kamionka, 320 ml", "Stoneware, 320 ml"), art: MUG },
    { name: t("Wazon Śliwka", "Plum vase"), price: t("189 zł", "€46"), note: t("Porcelana, 24 cm", "Porcelain, 24 cm"), art: VASE },
  ];
  const headline = t("Naczynia, które\nlubią codzienność", "Tableware made\nfor every day");
  const intro = t(
    "Toczymy je na kole w małych seriach i wypalamy w naszym piecu. Każde jest trochę inne.",
    "Thrown on the wheel in small batches and fired in our own kiln. No two are quite the same.",
  );

  const wide = s.frame(t("Strona główna / komputer", "Home / desktop"), { w: 1280, h: 1080, layout: "column", gap: 48, pad: [32, 72, 48, 72], fill: "paper", at: {
    phone: { size_mode: ["fixed", "hug"], layout: s.layoutAt({ layout: "column", gap: 32, pad: [20, 20, 32, 20] }) },
    tablet: { size_mode: ["fixed", "hug"], layout: s.layoutAt({ layout: "column", gap: 40, pad: [24, 40, 40, 40] }) },
  } }, [
    s.frame(t("Nawigacja", "Navigation"), { w: "fill", h: 48, layout: "row", gap: 32, align: "center" }, [
      s.text(t("Nazwa pracowni", "Studio name"), t("Glina i Ogień", "Clay & Fire"), { w: "fill", h: 32, size: 24, line: 32, weight: 600 }),
      ...nav.map((label) => s.text(label, label, { h: 24, at: { phone: { visible: false } } })),
      s.button(t("Koszyk", "Cart"), t("Koszyk (2)", "Cart (2)"), { w: 132, tone: "quiet" }),
    ]),
    s.frame(t("Pierwszy ekran", "Hero"), { w: "fill", h: 460, layout: "row", gap: 56, align: "center", at: {
      phone: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "column", gap: 28 }) },
      tablet: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "column", gap: 32 }) },
    } }, [
      s.frame(t("Tekst", "Copy"), { w: "fill", h: "hug", layout: "column", gap: 24 }, [
        s.text(t("Zapowiedź", "Eyebrow"), t("Nowa kolekcja: jesień", "New collection: autumn"), { w: "fill", h: "hug", fill: "accent", weight: 500 }),
        s.text(t("Nagłówek", "Headline"), headline, { w: "fill", h: "hug", size: 60, line: 68, role: "heading", at: { phone: { visible: false } } }),
        // The size of a text is the same at every width, so a phone has a smaller heading of its own.
        s.text(t("Nagłówek na telefonie", "Headline on a phone"), headline, { w: "fill", h: "hug", size: 40, line: 48, role: "heading", hidden: true, at: { phone: { visible: true } } }),
        s.text(t("Opis", "Description"), intro, { w: "fill", h: "hug", size: 20, line: 32, fill: "muted" }),
        s.frame(t("Przyciski", "Buttons"), { w: "fill", h: 48, layout: "row", gap: 12, at: { phone: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "column", gap: 12 }) } } }, [
          s.button(t("Zobacz kolekcję", "See the collection"), t("Zobacz kolekcję", "See the collection"), { w: 208, at: { phone: { size_mode: ["fill", "fixed"] } } }),
          s.button(t("Zapisz się na warsztat", "Book a workshop"), t("Zapisz się na warsztat", "Book a workshop"), { w: 224, tone: "quiet", at: { phone: { size_mode: ["fill", "fixed"] } } }),
        ]),
      ]),
      s.image(t("Ilustracja: naczynia", "Picture: vessels"), HERO, { w: 490, h: 460, radius: 24, at: { phone: { size_mode: ["fill", "fixed"], size: { height: 328 } }, tablet: { size_mode: ["fill", "fixed"], size: { height: 645 } } } }),
    ]),
    s.frame(t("Polecane", "Featured"), { w: "fill", h: "hug", layout: "column", gap: 20 }, [
      s.text(t("Nagłówek sekcji", "Section heading"), t("Najchętniej wybierane", "Most loved"), { w: "fill", h: "hug", size: 28, line: 36, role: "heading" }),
      s.frame(t("Produkty", "Products"), { w: "fill", h: "hug", layout: "row", gap: 24, at: { phone: { layout: s.layoutAt({ layout: "column", gap: 20 }) }, tablet: { layout: s.layoutAt({ layout: "row", gap: 16 }) } } }, goods.map((item) =>
        s.frame(item.name, { w: "fill", h: "hug", layout: "column", fill: "card", stroke: "line", radius: 16 }, [
          s.image(t("Zdjęcie", "Picture"), item.art, { w: "fill", h: 248, radius: 16, at: { phone: { size: { height: 237 } }, tablet: { size: { height: 148 } }, wide: { size: { height: 282 } } } }),
          s.frame(t("Opis produktu", "Product details"), { w: "fill", h: "hug", layout: "row", gap: 12, pad: [16, 20], align: "center", at: { tablet: { layout: s.layoutAt({ layout: "row", gap: 8, pad: [12, 14], align: "center" }) } } }, [
            s.frame(t("Nazwa i materiał", "Name and material"), { w: "fill", h: "hug", layout: "column", gap: 2 }, [
              s.text(t("Nazwa", "Name"), item.name, { w: "fill", h: "hug", size: 18, line: 26, weight: 500 }),
              s.text(t("Materiał", "Material"), item.note, { w: "fill", h: "hug", size: 14, line: 20, fill: "muted" }),
            ]),
            s.text(t("Cena", "Price"), item.price, { h: 26, size: 18, line: 26, fill: "accent", weight: 500 }),
          ]),
        ]),
      )),
    ]),
  ]);

  const phone = s.frame(t("Strona główna / telefon", "Home / phone"), { x: 1360, w: 390, h: 1080, layout: "column", gap: 20, pad: [20, 24, 24, 24], fill: "paper" }, [
    s.frame(t("Nawigacja", "Navigation"), { w: "fill", h: 48, layout: "row", gap: 12, align: "center" }, [
      s.text(t("Nazwa pracowni", "Studio name"), t("Glina i Ogień", "Clay & Fire"), { w: "fill", h: 28, size: 20, line: 28, weight: 600 }),
      s.button(t("Koszyk", "Cart"), t("Koszyk (2)", "Cart (2)"), { w: 132, tone: "quiet" }),
    ]),
    s.image(t("Ilustracja: naczynia", "Picture: vessels"), HERO, { w: "fill", h: 320, radius: 20, maxWidth: 342 }),
    s.text(t("Zapowiedź", "Eyebrow"), t("Nowa kolekcja: jesień", "New collection: autumn"), { w: "fill", h: "hug", fill: "accent", weight: 500 }),
    s.text(t("Nagłówek", "Headline"), headline, { w: "fill", h: "hug", size: 36, line: 44, role: "heading" }),
    s.text(t("Opis", "Description"), intro, { w: "fill", h: "hug", fill: "muted" }),
    s.button(t("Zobacz kolekcję", "See the collection"), t("Zobacz kolekcję", "See the collection"), { w: 342 }),
    s.frame(t("Lista produktów", "Product list"), { w: "fill", h: "hug", layout: "column", gap: 12 }, goods.map((item) =>
      s.frame(item.name, { w: "fill", h: "hug", layout: "row", gap: 16, pad: [12, 16, 12, 12], align: "center", fill: "card", stroke: "line", radius: 14 }, [
        s.image(t("Zdjęcie", "Picture"), item.art, { w: 84, h: 60, radius: 8 }),
        s.frame(t("Nazwa i materiał", "Name and material"), { w: "fill", h: "hug", layout: "column", gap: 2 }, [
          s.text(t("Nazwa", "Name"), item.name, { w: "fill", h: "hug", line: 24, weight: 500 }),
          s.text(t("Materiał", "Material"), item.note, { w: "fill", h: "hug", size: 14, line: 20, fill: "muted" }),
        ]),
        s.text(t("Cena", "Price"), item.price, { h: 24, fill: "accent", weight: 500 }),
      ]),
    )),
  ]);

  return s.document(
    t("Strona pracowni ceramiki", "Pottery studio page"),
    s.page(t("Strona główna", "Home"), [wide, phone]),
    s.buttonComponent(t("Przycisk", "Button"), t("Dalej", "Continue"), "pine"),
    true,
  );
}

/** Orders of an online shop on one screen: figures, a chart and a list to act on. */
function dashboard(t: (pl: string, en: string) => string): Document {
  const s = studio("dashboard", {
    paper: [t("tło/strona", "surface/page"), "#F4F6FA"],
    card: [t("tło/karta", "surface/card"), "#FFFFFF"],
    side: [t("tło/menu", "surface/menu"), "#16213A"],
    sideActive: [t("tło/menu wybrane", "surface/menu selected"), "#2A3A5F"],
    onSide: [t("tekst/w menu", "text/in menu"), "#DCE4F5"],
    ink: [t("tekst/główny", "text/main"), "#172033"],
    muted: [t("tekst/dodatkowy", "text/secondary"), "#566179"],
    accent: [t("akcent/główny", "accent/main"), "#2F55D4"],
    accentSoft: [t("akcent/jasny", "accent/soft"), "#C9D5FA"],
    onAccent: [t("tekst/na akcencie", "text/on accent"), "#FFFFFF"],
    line: [t("linia/delikatna", "line/soft"), "#DFE4EE"],
    good: [t("stan/dobrze", "status/good"), "#14693F"],
    goodSoft: [t("stan/dobrze tło", "status/good surface"), "#DDF3E6"],
    wait: [t("stan/uwaga", "status/attention"), "#8A4B00"],
    waitSoft: [t("stan/uwaga tło", "status/attention surface"), "#FCEBD2"],
  }, t);
  const menu = [t("Przegląd", "Overview"), t("Zamówienia", "Orders"), t("Produkty", "Products"), t("Klienci", "Customers"), t("Ustawienia", "Settings")];
  const figures = [
    { name: t("Sprzedaż", "Sales"), value: t("48 260 zł", "€11,240"), change: t("+12% od zeszłego tygodnia", "+12% on last week") },
    { name: t("Zamówienia", "Orders"), value: "312", change: t("+24 od zeszłego tygodnia", "+24 on last week") },
    { name: t("Średni koszyk", "Average basket"), value: t("155 zł", "€36"), change: t("+3% od zeszłego tygodnia", "+3% on last week") },
    { name: t("Do wysłania", "To ship"), value: "18", change: t("5 czeka dłużej niż dzień", "5 waiting over a day") },
  ];
  const days = [
    [t("Pn", "Mon"), 96], [t("Wt", "Tue"), 128], [t("Śr", "Wed"), 112], [t("Cz", "Thu"), 156], [t("Pt", "Fri"), 196], [t("So", "Sat"), 172], [t("Nd", "Sun"), 88],
  ] as const;
  const ready = t("Gotowe", "Ready"), waiting = t("Czeka", "Waiting");
  const orders = [
    { id: "#1048", who: t("Sklep Morela", "Apricot Store"), sum: t("428 zł", "€98"), ok: false },
    { id: "#1047", who: t("Kawiarnia Lipa", "Linden Café"), sum: t("1 260 zł", "€290"), ok: true },
    { id: "#1046", who: t("Biuro Północ", "North Office"), sum: t("89 zł", "€21"), ok: true },
    { id: "#1045", who: t("Pracownia Len", "Linen Workshop"), sum: t("642 zł", "€148"), ok: false },
    { id: "#1044", who: t("Hotel Zatoka", "Bay Hotel"), sum: t("2 310 zł", "€532"), ok: true },
    { id: "#1043", who: t("Szkoła Muzyczna", "Music School"), sum: t("174 zł", "€40"), ok: true },
    { id: "#1042", who: t("Galeria Most", "Bridge Gallery"), sum: t("960 zł", "€221"), ok: true },
  ];

  const screen = s.frame(t("Panel sprzedaży", "Sales dashboard"), { w: 1440, h: 900, layout: "row", fill: "paper", at: { phone: { size_mode: ["fixed", "hug"], layout: s.layoutAt({ layout: "column" }) }, tablet: { size_mode: ["fixed", "hug"] } } }, [
    s.frame("Menu", { w: 232, h: "fill", layout: "column", gap: 4, pad: [28, 16], fill: "side", at: { phone: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "column", pad: [16, 8, 0, 8] }) }, tablet: { size: { width: 212 } } } }, [
      s.frame(t("Marka", "Brand"), { w: "fill", h: 56, layout: "row", gap: 12, pad: [0, 12, 16, 12], align: "center" }, [
        s.shape(t("Znak", "Mark"), { w: 24, h: 24, fill: "accentSoft", radius: 7 }),
        s.text(t("Nazwa", "Name"), "Magazynek", { w: "fill", h: 28, size: 20, line: 28, fill: "onAccent", weight: 600 }),
      ]),
      ...menu.map((label, index) =>
        s.frame(label, { w: "fill", h: 44, layout: "row", pad: [10, 12], align: "center", radius: 8, at: { phone: { visible: false } }, ...(index === 0 ? { fill: "sideActive" } : {}) }, [
          s.text(t("Etykieta", "Label"), label, { w: "fill", h: 24, fill: index === 0 ? "onAccent" : "onSide" }),
        ]),
      ),
    ]),
    s.frame(t("Treść", "Content"), { w: "fill", h: "fill", layout: "column", gap: 24, pad: 32, at: { phone: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "column", gap: 20, pad: [24, 16] }) }, tablet: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "column", gap: 20, pad: 24 }) } } }, [
      s.frame(t("Pasek tytułu", "Title bar"), { w: "fill", h: "hug", layout: "row", gap: 16, align: "center", at: { phone: { layout: s.layoutAt({ layout: "column", gap: 16 }) }, tablet: { layout: s.layoutAt({ layout: "column", gap: 16 }) } } }, [
        s.frame(t("Tytuł", "Title"), { w: "fill", h: "hug", layout: "column", gap: 4 }, [
          s.text(t("Nagłówek", "Heading"), t("Dzień dobry, oto Twój tydzień", "Good morning, here is your week"), { w: "fill", h: "hug", size: 28, line: 36, role: "heading" }),
          s.text(t("Zakres dat", "Date range"), t("15–21 grudnia", "15–21 December"), { w: "fill", h: "hug", line: 24, fill: "muted" }),
        ]),
        s.button(t("Dodaj zamówienie", "Add an order"), t("Dodaj zamówienie", "Add an order"), { w: 200 }),
      ]),
      s.frame(t("Liczby", "Figures"), { w: "fill", h: "hug", layout: "row", gap: 16, at: { phone: { layout: { kind: "grid", columns: 2, gap: 12, row_gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "justify" } }, tablet: { layout: { kind: "grid", columns: 2, gap: 12, row_gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "justify" } } } }, figures.map((figure, index) =>
        s.frame(figure.name, { w: "fill", h: "hug", layout: "column", gap: 6, pad: 20, fill: "card", stroke: "line", radius: 14, at: { phone: { layout: s.layoutAt({ layout: "column", gap: 4, pad: [16, 12] }) } } }, [
          s.text(t("Nazwa", "Name"), figure.name, { w: "fill", h: "hug", size: 14, line: 20, fill: "muted" }),
          s.text(t("Wartość", "Value"), figure.value, { w: "fill", h: "hug", size: 32, line: 40, weight: 600 }),
          s.text(t("Zmiana", "Change"), figure.change, { w: "fill", h: "hug", size: 14, line: 20, fill: index === 3 ? "wait" : "good" }),
        ]),
      )),
      s.frame(t("Wykres i lista", "Chart and list"), { w: "fill", h: "fill", layout: "row", gap: 16, at: { phone: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "column", gap: 16 }) }, tablet: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "column", gap: 16 }) } } }, [
        s.frame(t("Wykres sprzedaży", "Sales chart"), { w: "fill", h: "fill", layout: "column", gap: 20, pad: 24, fill: "card", stroke: "line", radius: 14, at: { phone: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "column", gap: 20, pad: 16 }) }, tablet: { size_mode: ["fill", "hug"] } } }, [
          s.text(t("Nagłówek", "Heading"), t("Zamówienia w tygodniu", "Orders this week"), { w: "fill", h: "hug", size: 20, line: 28, role: "heading" }),
          s.frame(t("Słupki", "Bars"), { w: "fill", h: "fill", layout: "row", gap: 16, align: "end", at: { phone: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "row", gap: 8, align: "end" }) }, tablet: { size_mode: ["fill", "hug"] } } }, days.map(([day, count]) =>
            s.frame(day, { w: "fill", h: "hug", layout: "column", gap: 8 }, [
              s.text(t("Liczba", "Count"), String(Math.round(count / 3.4)), { w: "fill", h: 20, size: 14, line: 20, align: "center" }),
              s.shape(t("Słupek", "Bar"), { w: "fill", h: count * 2, fill: count === 196 ? "accent" : "accentSoft", radius: 6, at: { phone: { size: { height: count } }, tablet: { size: { height: count } } } }),
              s.text(t("Dzień", "Day"), day, { w: "fill", h: 20, size: 14, line: 20, fill: "muted", align: "center" }),
            ]),
          )),
        ]),
        s.frame(t("Ostatnie zamówienia", "Latest orders"), { w: "fill", h: "fill", layout: "column", gap: 12, pad: 24, fill: "card", stroke: "line", radius: 14, at: { phone: { size_mode: ["fill", "hug"], layout: s.layoutAt({ layout: "column", gap: 12, pad: 16 }) }, tablet: { size_mode: ["fill", "hug"] } } }, [
          s.text(t("Nagłówek", "Heading"), t("Ostatnie zamówienia", "Latest orders"), { w: "fill", h: "hug", size: 20, line: 28, role: "heading" }),
          ...orders.flatMap((order) => [
            s.shape(t("Linia", "Line"), { w: "fill", h: 1, fill: "line" }),
            s.frame(order.id, { w: "fill", h: 48, layout: "row", gap: 12, align: "center", at: { phone: { layout: s.layoutAt({ layout: "row", gap: 8, align: "center" }) } } }, [
              s.text(t("Numer", "Number"), order.id, { w: 56, h: 24, fill: "muted", at: { phone: { visible: false } } }),
              s.text(t("Klient", "Customer"), order.who, { w: "fill", h: 24, weight: 500 }),
              s.text(t("Kwota", "Amount"), order.sum, { w: 76, h: 24, align: "right" }),
              s.frame(t("Stan", "Status"), { w: 88, h: 28, layout: "row", pad: [4, 8], align: "center", fill: order.ok ? "goodSoft" : "waitSoft", radius: 14 }, [
                s.text(t("Etykieta", "Label"), order.ok ? ready : waiting, { w: "fill", h: 20, size: 14, line: 20, fill: order.ok ? "good" : "wait", align: "center", weight: 500 }),
              ]),
            ]),
          ]),
        ]),
      ]),
    ]),
  ]);

  return s.document(t("Panel sprzedaży sklepu", "Shop sales dashboard"), s.page(t("Przegląd", "Overview"), [screen]), s.buttonComponent(t("Przycisk", "Button"), t("Dalej", "Continue"), "side"), true);
}

/** A walking app: three phone screens joined by links, so the preview can be clicked through. */
function mobile(t: (pl: string, en: string) => string): Document {
  const s = studio("mobile", {
    paper: [t("tło/strona", "surface/page"), "#F7F9F5"],
    card: [t("tło/karta", "surface/card"), "#FFFFFF"],
    ink: [t("tekst/główny", "text/main"), "#17261E"],
    muted: [t("tekst/dodatkowy", "text/secondary"), "#53655B"],
    accent: [t("akcent/las", "accent/forest"), "#1F5A42"],
    accentSoft: [t("akcent/mech", "accent/moss"), "#DCEBDD"],
    onAccent: [t("tekst/na akcencie", "text/on accent"), "#FFFFFF"],
    line: [t("linia/delikatna", "line/soft"), "#DCE4DA"],
    night: [t("akcent/noc", "accent/night"), "#3B4B43"],
  }, t);
  const lake = { name: t("Dolina Pięciu Jezior", "Valley of Five Lakes"), art: VALLEY, note: t("9 km, około 3 godziny", "9 km, about 3 hours") };
  const wood = { name: t("Ścieżka przez bór", "Pine wood path"), art: FOREST, note: t("5 km, około 1,5 godziny", "5 km, about 1.5 hours") };
  const phone = (name: string, x: number, key: string, children: Draft[]) =>
    s.frame(name, { x, w: 390, h: 844, layout: "column", gap: 20, pad: [48, 24, 24, 24], fill: "paper" }, children, key);
  const fact = (value: string, label: string) =>
    s.frame(label, { w: "fill", h: "hug", layout: "column", gap: 2, pad: 16, fill: "accentSoft", radius: 14 }, [
      s.text(t("Wartość", "Value"), value, { w: "fill", h: "hug", size: 20, line: 28, fill: "accent", weight: 600 }),
      s.text(t("Nazwa", "Name"), label, { w: "fill", h: "hug", size: 14, line: 20, fill: "muted" }),
    ]);
  const step = (label: string) =>
    s.frame(label, { w: "fill", h: 48, layout: "row", gap: 12, align: "center" }, [
      s.shape(t("Punkt", "Dot"), { w: 12, h: 12, fill: "accent" }, "ellipse"),
      s.text(t("Tekst", "Text"), label, { w: "fill", h: 24 }),
    ]);

  const list = phone(t("1. Wybór szlaku", "1. Choose a trail"), 0, "list", [
    s.frame(t("Powitanie", "Greeting"), { w: "fill", h: "hug", layout: "column", gap: 4 }, [
      s.text(t("Nagłówek", "Heading"), t("Dokąd dzisiaj?", "Where to today?"), { w: "fill", h: "hug", size: 32, line: 40, role: "heading" }),
      s.text(t("Pogoda", "Weather"), t("Słonecznie, 14°C do wieczora", "Sunny, 14°C until evening"), { w: "fill", h: "hug", fill: "muted" }),
    ]),
    ...[lake, wood].map((trail, index) =>
      s.frame(trail.name, { w: "fill", h: "hug", layout: "column", fill: "card", stroke: "line", radius: 18 }, [
        s.image(t("Ilustracja", "Picture"), trail.art, { w: "fill", h: 212, radius: 18 }),
        s.frame(t("Opis szlaku", "Trail details"), { w: "fill", h: "hug", layout: "column", gap: 2, pad: 16 }, [
          s.text(t("Nazwa", "Name"), trail.name, { w: "fill", h: "hug", size: 20, line: 28, weight: 600 }),
          s.text(t("Długość i czas", "Length and time"), trail.note, { w: "fill", h: "hug", size: 14, line: 20, fill: "muted" }),
        ]),
      ], index === 0 ? "open-trail" : undefined),
    ),
  ]);
  const detail = phone(t("2. Szczegóły", "2. Details"), 470, "detail", [
    s.image(t("Ilustracja", "Picture"), VALLEY, { w: "fill", h: 220, radius: 18 }),
    s.text(t("Nagłówek", "Heading"), lake.name, { w: "fill", h: "hug", size: 28, line: 36, role: "heading" }),
    s.text(t("Opis", "Description"), t("Łagodne podejście wzdłuż potoku, a potem pięć jezior jedno nad drugim.", "A gentle climb along the stream, then five lakes one above another."), { w: "fill", h: "hug", fill: "muted" }),
    s.frame(t("Dane szlaku", "Trail facts"), { w: "fill", h: "hug", layout: "row", gap: 12 }, [
      fact("9 km", t("Długość", "Length")),
      fact("3 h", t("Czas", "Time")),
      fact("420 m", t("Podejście", "Climb")),
    ]),
    s.frame(t("Co zabrać", "What to take"), { w: "fill", h: "fill", layout: "column" }, [
      s.text(t("Nagłówek sekcji", "Section heading"), t("Co zabrać", "What to take"), { w: "fill", h: "hug", size: 20, line: 28, role: "heading" }),
      step(t("Woda, co najmniej litr", "Water, at least a litre")),
      step(t("Kurtka od wiatru", "A wind jacket")),
      step(t("Naładowany telefon", "A charged phone")),
    ]),
    s.button(t("Zacznij wędrówkę", "Start walking"), t("Zacznij wędrówkę", "Start walking"), { w: 342 }, "start-walk"),
  ]);
  const done = phone(t("3. Na szlaku", "3. On the trail"), 940, "walk", [
    s.text(t("Nagłówek", "Heading"), t("Jesteś na szlaku", "You are on the trail"), { w: "fill", h: "hug", size: 32, line: 40, role: "heading" }),
    s.frame(t("Postęp", "Progress"), { w: "fill", h: "hug", layout: "column", gap: 12, pad: 20, fill: "accent", radius: 18 }, [
      s.text(t("Etykieta", "Label"), t("Do następnego jeziora", "To the next lake"), { w: "fill", h: "hug", fill: "onAccent" }),
      s.text(t("Wartość", "Value"), t("1,2 km", "1.2 km"), { w: "fill", h: "hug", size: 48, line: 56, fill: "onAccent", weight: 600 }),
      s.frame(t("Pasek postępu", "Progress bar"), { w: "fill", h: 8, layout: "row", fill: "night", radius: 4 }, [s.shape(t("Pokonana część", "Part done"), { w: 180, h: 8, fill: "accentSoft", radius: 4 })]),
    ]),
    s.frame(t("Dane", "Facts"), { w: "fill", h: "hug", layout: "row", gap: 12 }, [fact(t("5,4 km", "5.4 km"), t("Za Tobą", "Behind you")), fact("1:48", t("W drodze", "On the way"))]),
    s.frame(t("Następne punkty", "Next points"), { w: "fill", h: "fill", layout: "column" }, [
      s.text(t("Nagłówek sekcji", "Section heading"), t("Przed Tobą", "Ahead of you"), { w: "fill", h: "hug", size: 20, line: 28, role: "heading" }),
      step(t("Drewniany most", "Wooden bridge")),
      step(t("Trzecie jezioro", "Third lake")),
      step(t("Schronisko z zupą", "Mountain hut with soup")),
    ]),
    s.image(t("Ilustracja", "Picture"), FOREST, { w: "fill", h: 152, radius: 18 }),
    s.button(t("Zakończ wędrówkę", "Finish the walk"), t("Zakończ wędrówkę", "Finish the walk"), { w: 342, tone: "quiet" }, "finish-walk"),
  ]);

  const page = s.page(t("Wędrówka", "Walk"), [list, detail, done]);
  const link = (id: string, from: string, to: string) => ({
    id: { value: `mobile-link-${id}` },
    source_node_id: { value: `mobile-${from}` },
    trigger: "click" as const,
    target_frame_id: { value: `mobile-${to}` },
  });
  page.prototype = {
    start_frame_id: { value: "mobile-list" },
    links: [link("open", "open-trail", "detail"), link("start", "start-walk", "walk"), link("finish", "finish-walk", "list")],
  };
  return s.document(t("Aplikacja na szlak", "Trail app"), page, s.buttonComponent(t("Przycisk", "Button"), t("Dalej", "Continue"), "night"));
}

/** The first exercise: one finished phone screen, with a heading that is easy to find and to change. */
function first(t: (pl: string, en: string) => string): Document {
  const s = studio("first", {
    paper: [t("tło/strona", "surface/page"), "#F5F3EE"],
    card: [t("tło/karta", "surface/card"), "#FFFFFF"],
    ink: [t("tekst/główny", "text/main"), "#18181B"],
    muted: [t("tekst/dodatkowy", "text/secondary"), "#55555E"],
    accent: [t("akcent/śliwka", "accent/plum"), "#5B3A6B"],
    onAccent: [t("tekst/na akcencie", "text/on accent"), "#FFFFFF"],
    line: [t("linia/delikatna", "line/soft"), "#E2DED4"],
    night: [t("akcent/noc", "accent/night"), "#34343C"],
  }, t);
  const fact = (name: string, value: string) =>
    s.frame(name, { w: "fill", h: "hug", layout: "column", gap: 2, pad: 16, fill: "card", stroke: "line", radius: 14 }, [
      s.text(t("Nazwa", "Name"), name, { w: "fill", h: "hug", size: 14, line: 20, fill: "muted" }),
      s.text(t("Wartość", "Value"), value, { w: "fill", h: "hug", size: 18, line: 26, weight: 500 }),
    ]);
  const screen = s.frame("Forma", { w: 390, h: 740, layout: "column", gap: 20, pad: [32, 24, 24, 24], fill: "paper" }, [
    s.text(t("Nazwa sklepu", "Shop name"), "Forma", { w: "fill", h: "hug", size: 20, line: 28, fill: "accent", weight: 600 }),
    s.text(t("Nagłówek", "Heading"), t("Przedmioty, które zmieniają przestrzeń", "Objects that change a room"), { w: "fill", h: "hug", size: 32, line: 40, role: "heading" }),
    s.image(t("Zdjęcie: wazon", "Picture: vase"), VASE, { w: "fill", h: 232, radius: 18 }),
    s.text(t("Opis", "Description"), t("Wazon z porcelany, robiony ręcznie. Jedna gałązka wystarczy, żeby pokój wyglądał inaczej.", "A porcelain vase, made by hand. One branch is enough to make a room look different."), { w: "fill", h: "hug", fill: "muted" }),
    s.frame(t("Szczegóły", "Details"), { w: "fill", h: "fill", layout: "row", gap: 12 }, [
      fact(t("Wysokość", "Height"), "24 cm"),
      fact(t("Cena", "Price"), t("189 zł", "€46")),
    ]),
    s.button(t("Dodaj do koszyka", "Add to the cart"), t("Dodaj do koszyka", "Add to the cart"), { w: 342 }),
  ]);
  return s.document(t("Forma: pierwsze ćwiczenie", "Forma: first exercise"), s.page("Forma", [screen]), s.buttonComponent(t("Przycisk", "Button"), t("Dalej", "Continue"), "night"));
}

const BUILD: Record<ExampleId, (t: (pl: string, en: string) => string) => Document> = {
  "example-landing": landing,
  "example-dashboard": dashboard,
  "example-mobile": mobile,
  "example-first": first,
};
const made = new Map<string, Document>();

/** The document of an example in one language; always the same object, so nobody may change it. */
export function exampleDocument(id: ExampleId, locale: Locale): Document {
  const key = `${id}:${locale}`;
  let document = made.get(key);
  if (!document) made.set(key, (document = BUILD[id]((pl, en) => (locale === "pl" ? pl : en))));
  return document;
}
