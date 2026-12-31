import * as React from "react";
import { useSaid } from "../components/saidAt.ts";
import { flushSync } from "react-dom";
import { ChevronRight, CircleCheck, Moon, Plus, Sun, TriangleAlert } from "lucide-react";
import { formatLocaleNumber } from "../i18n/format.ts";
import { ColourField } from "../components/ColourField.tsx";
import { LiveEditContext } from "../components/liveEdit.ts";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import {
  createId,
  effectiveArtworkTheme,
  exportTokensToDtcg,
  importTokensFromDtcg,
  joinCollections,
  isTokenTier,
  parseColorValue,
  styleFace,
  familyFaces,
  allFamilies,
  styleFamilyName,
  styleFamilyValue,
  parseDimensionValue,
  resolveToken,
  tokenResolver,
  TOKEN_TIERS,
  releasedTokenPlaces,
  wouldCreateAliasCycle,
  type ApplyResult,
  type ArtworkTheme,
  type ColorValue,
  type CommandResult,
  type Document,
  type PreviewResult,
  type Token,
  type TokenBindingProperty,
  type TokenKind,
  type TokenTier,
  type TypographyValue,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import type { CanvasBatch, SceneBox } from "./types.ts";
import {
  bindNodeTokenCommand,
  createTokenCommand,
  deleteTokenCommand,
  storedTokenUsage,
  tokenUseCount,
  tokenDeletionNotes,
  evaluateColorContrast,
  setArtworkThemeCommand,
  updateTokenCommand,
  type TokenCommandResult,
} from "./tokenCommand.ts";
import { followProjectFaces, loadEngineFaces, styleSampleFont } from "./engineFaces.ts";
import { LibraryAside } from "./LibraryAside.tsx";
import { LibraryEditor } from "./LibraryEditor.tsx";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { hexCode, MetricSample, SwatchLegend, TokenRow, TokenSwatches, TypeSample } from "./TokenRow.tsx";
import { ValueLibrary } from "./ValueLibrary.tsx";
import { TokenList } from "./TokenList.tsx";
import { StyleList } from "./StyleList.tsx";
import { TokenMore } from "./TokenMore.tsx";
import { tokenValueText } from "./tokenValueText.ts";
import { layersUsing, useWords } from "./variableEdits.ts";
import { TokenDeletionNotes } from "./TokenDeletionNotes.tsx";
import { linkColorCommand, unlinkedColors } from "./unlinkedColors.ts";
import { ComponentLibrarySection } from "./ComponentLibrarySection.tsx";
import { LibraryComponentCards } from "./LibraryComponentCards.tsx";
import type { InsertOnCanvas } from "./newLayer.ts";
import type { IconLibraryProps } from "./iconLibrary.ts";
import { TokenSystemPanel } from "./TokenSystemPanel.tsx";
import { LibraryVersionsPanel } from "./LibraryVersionsPanel.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { layerLabel, pageWord, shortList } from "../i18n/shownName.ts";

/** What a token of the library can be given to on the selected layer. */
type BoundProperty = Extract<TokenBindingProperty, "fill" | "gap" | "radius" | "typography">;

/** What of a form is drawn: in the list of all tokens one way to a new token serves every kind. */
type EditorPart = "both" | "button" | "form";
export type LibrarySection = "overview" | "icons" | "colors" | "typography" | "spacing" | "values" | "styles" | "components" | "system" | "versions";

export interface LibraryPanelProps {
  document: Document;
  pageId: string;
  selection: readonly string[];
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onSelectionChange?: (ids: string[]) => void;
  /** Selects the instances of a component; for another page, opens that page. */
  onSelectInstances?: (pageId: string, ids: string[]) => void;
  /** Applies a delete batch; the text says why it could not. */
  onDeleteComponent?: import("./DeleteComponentDialog.tsx").DeleteComponentDialogProps["onDelete"];
  /** Opens the components view, where every component stands as a card. */
  onSeeAllComponents?: () => void;
  /** P1-B-05: adds a new instance where it can be seen and covers nothing. */
  onInsert?: InsertOnCanvas;
  /** The boxes drawn on the page: a component is as large as its layer is seen. */
  sceneNodes?: readonly SceneBox[] | null;
  onStatus?: (message: string) => void;
  /** Opens the window that changes one color everywhere; null: no color chosen yet. */
  onReplaceColor?: (color: ColorValue | null) => void;
  /** Renderer for component previews (DS14); defaults to the canvas WASM renderer. */
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
  assetUrls?: Readonly<Record<string, string>>;
  /** The panel on the other side: with it a token is edited there and the list stays whole. Without it, under the list. */
  editorHost?: HTMLElement | null;
  /** V5-F09: the built-in icons; without it the panel has no section of them. */
  icons?: IconLibraryProps;
  /** A section another part of the editor asks for; `onSectionShown` says that it is open. */
  wantedSection?: LibrarySection | null;
  onSectionShown?: () => void;
}

// The icons, their search and their data are read when somebody opens them.
const IconPanel = React.lazy(() => import("./IconPanel.tsx"));

const DEFAULT_BG_LIGHT: ColorValue = { r: 248, g: 249, b: 252, a: 255 };
const DEFAULT_BG_DARK: ColorValue = { r: 24, g: 27, b: 37, a: 255 };

const LIBRARY_SECTIONS: ReadonlyArray<readonly [LibrarySection, MessageKey]> = [
  ["overview", "library.tab.overview"],
  ["icons", "library.tab.icons"],
  ["components", "library.tab.components"],
  ["colors", "library.tab.colors"],
  ["typography", "library.tab.type"],
  ["spacing", "library.tab.spacing"],
  ["values", "library.tab.values"],
  ["styles", "styles.tab"],
  ["system", "library.tab.system"],
  ["versions", "library.tab.versions"],
];

interface ExampleToken {
  name: MessageKey;
  kind: "typography" | "spacing" | "radius";
  value: number | TypographyValue;
}
/** What an empty section shows, and puts in when the person wants it. */
const EXAMPLE_STYLES: readonly ExampleToken[] = [
  { name: "library.example.heading", kind: "typography", value: { font_family: "Inter", font_size: 32, line_height: 40, font_weight: 700 } },
  { name: "library.example.body", kind: "typography", value: { font_family: "Inter", font_size: 16, line_height: 24, font_weight: 400 } },
];
const EXAMPLE_METRICS: readonly ExampleToken[] = [
  { name: "library.example.small", kind: "spacing", value: 8 },
  { name: "library.example.medium", kind: "spacing", value: 16 },
  { name: "library.example.card", kind: "radius", value: 12 },
];

export const LibraryPanel: React.FC<LibraryPanelProps> = ({
  document,
  pageId,
  selection,
  onCommand,
  onPreview,
  onSelectionChange,
  onSelectInstances,
  onDeleteComponent,
  onSeeAllComponents,
  onInsert,
  sceneNodes,
  onStatus,
  onReplaceColor,
  loadRenderer,
  assetUrls,
  editorHost = null,
  icons,
  wantedSection = null,
  onSectionShown,
}) => {
  const { t, locale } = useI18n();
  const idPrefix = React.useId();
  const [componentId, setComponentId] = React.useState<string | null>(null);
  const [section, setSection] = React.useState<LibrarySection>(icons?.wanted ? "icons" : "overview");
  const iconsWanted = icons?.wanted;
  const iconsShown = icons?.onShown;
  React.useEffect(() => {
    if (!iconsWanted) return;
    setSection("icons");
    iconsShown?.();
  }, [iconsWanted, iconsShown]);
  const [status, setStatus] = useSaid<{ text: string; isError: boolean } | null>(null, null, document.manifest.revision);
  const [selectedTokenId, setSelectedTokenId] = React.useState<string | null>(null);
  const [valueEditId, setValueEditId] = React.useState<string | null>(null);
  /** The list of all tokens opens the form of whatever kind was pressed; this says which one is up. */
  const [allForm, setAllForm] = React.useState<"values" | "colors" | "typography" | "spacing">("values");

  // DTCG export / import UI state
  const [dtcgExportJson, setDtcgExportJson] = React.useState<string | null>(null);
  const [dtcgExportWarnings, setDtcgExportWarnings] = React.useState<string[]>([]);
  const [dtcgImportText, setDtcgImportText] = React.useState("");
  const [dtcgImportDiag, setDtcgImportDiag] = React.useState<string[]>([]);

  // The form of a token stands in the panel on the other side (editorHost) and gives its place back when it is closed.
  const [aside, setAside] = React.useState(false);
  const opener = React.useRef<HTMLElement | null>(null);
  const openAside = () => {
    if (!editorHost) return;
    if (!aside) opener.current = window.document.activeElement as HTMLElement | null;
    setAside(true);
  };
  const closeAside = () => {
    // The list may lie under the form; it has to be there again to take the focus.
    flushSync(() => setAside(false));
    opener.current?.focus();
  };
  const sectionList = React.useRef<HTMLSelectElement>(null);
  // Deleting the token in its form closes the form too. The row that opened it is gone, so the focus
  // falls back to the section list when the opener is no longer in the document.
  const closeAsideAfterDelete = () => {
    flushSync(() => setAside(false));
    if (opener.current?.isConnected) opener.current.focus();
    else sectionList.current?.focus();
  };
  // A layer that is chosen on the canvas wants its properties there. An example of a component that was just inserted is
  // chosen too, but then the user is still among the examples.
  const chosen = selection.join();
  const inserting = React.useRef(false);
  React.useEffect(() => {
    if (chosen && !inserting.current) setAside(false);
    inserting.current = false;
  }, [chosen]);

  // Color token draft state (Screen 44)
  const [colorEditId, setColorEditId] = React.useState<string | null>(null);
  const [colorName, setColorName] = React.useState("brand.primary");
  const [colorLightHex, setColorLightHex] = React.useState("#5849D5");
  // The color of its own that the dark theme has; empty: it never had one. It is kept while the box is cleared.
  const [ownDarkHex, setOwnDarkHex] = React.useState("#B2A9FF");
  const [colorHasDarkMode, setColorHasDarkMode] = React.useState(true);
  // Without a color of its own the dark theme uses the light one, so that is what its field shows.
  const colorDarkHex = colorHasDarkMode ? ownDarkHex : colorLightHex;
  const [colorAliasId, setColorAliasId] = React.useState<string>("");
  const [contrastRefTokenId, setContrastRefTokenId] = React.useState<string>("");

  // Typography token draft state (Screen 45)
  const [typoEditId, setTypoEditId] = React.useState<string | null>(null);
  const [typoName, setTypoName] = React.useState("type.body");
  const [typoFamily, setTypoFamily] = React.useState("Inter");
  const [typoSize, setTypoSize] = React.useState("14");
  const [typoLineHeight, setTypoLineHeight] = React.useState("21");
  const [typoWeight, setTypoWeight] = React.useState("400");
  const [typoLetterSpacing, setTypoLetterSpacing] = React.useState("0");
  const [typoAliasId, setTypoAliasId] = React.useState<string>("");

  // Spacing & radius token draft state (Screen 46)
  const [metricEditId, setMetricEditId] = React.useState<string | null>(null);
  const [metricKind, setMetricKind] = React.useState<"spacing" | "radius">("spacing");
  const [metricName, setMetricName] = React.useState("space.4");
  const [metricValue, setMetricValue] = React.useState("16");
  const [metricAliasId, setMetricAliasId] = React.useState<string>("");
  const [metricUnit, setMetricUnit] = React.useState<"px" | "rem">("px");
  // DS01: tier of the token being edited in whichever form is open ("" = unclassified).
  const [tokenTier, setTokenTier] = React.useState<TokenTier | "">("");
  // The open form as it was when it was opened or saved last: without a change there is nothing to save.
  const [formLoads, setFormLoads] = React.useState(0);
  const [clean, setClean] = React.useState({ load: 0, form: "", token: "" });
  /** The save button holds the focus. */
  const [saveFocused, setSaveFocused] = React.useState(false);

  const artworkTheme = effectiveArtworkTheme(document);
  const allResolver = React.useMemo(() => tokenResolver(document.tokens), [document]);
  const page = document.manifest.pages.find((p) => p.id.value === pageId) ?? null;
  const selectedNode =
    selection.length === 1 && page ? page.nodes.find((n) => n.id.value === selection[0]) ?? null : null;

  const report = React.useCallback(
    (text: string, isError: boolean) => {
      setStatus({ text, isError });
      onStatus?.(text);
    },
    [onStatus],
  );

  const runTokenCommand = React.useCallback(
    (built: TokenCommandResult, successMessage?: string): boolean => {
      if (!built.ok) {
        report(built.message, true);
        return false;
      }
      if (onPreview) {
        const preview = onPreview(built.batch);
        if (!preview.ok) {
          report(preview.error.message, true);
          return false;
        }
      }
      const applied = onCommand(built.batch);
      if (!applied.ok) {
        report(applied.error.message, true);
        return false;
      }
      if (successMessage) {
        report(successMessage, false);
      } else {
        setStatus(null);
      }
      return true;
    },
    [onCommand, onPreview, report],
  );

  const colorTokens = React.useMemo(
    () => document.tokens.filter((t) => t.kind.kind === "color"),
    [document.tokens],
  );
  // A colour collection is the first part of the name of a token, before a dot (the DTCG group) or a slash.
  const colorCollections = React.useMemo(() => {
    const groups = new Map<string, typeof colorTokens>();
    for (const token of colorTokens) {
      const end = token.name.search(/[./]/);
      const collection = end > 0 ? token.name.slice(0, end) : "";
      groups.set(collection, [...(groups.get(collection) ?? []), token]);
    }
    return [...groups];
  }, [colorTokens]);
  const typoTokens = React.useMemo(
    () => document.tokens.filter((t) => t.kind.kind === "typography"),
    [document.tokens],
  );
  const spacingTokens = React.useMemo(
    () => document.tokens.filter((t) => t.kind.kind === "spacing"),
    [document.tokens],
  );
  const radiusTokens = React.useMemo(
    () => document.tokens.filter((t) => t.kind.kind === "radius"),
    [document.tokens],
  );
  const metricTokens = React.useMemo(
    () => document.tokens.filter((t) => t.kind.kind === "spacing" || t.kind.kind === "radius"),
    [document.tokens],
  );

  const unlinked = React.useMemo(() => unlinkedColors(document), [document]);

  // The samples of the text styles are written with the files the canvas draws them with.
  React.useEffect(() => {
    void loadEngineFaces();
    return followProjectFaces(document.fonts);
  }, [document.fonts]);
  const unlinkedLayers = unlinked.reduce((sum, entry) => sum + entry.layers.length, 0);
  const [unlinkedOpen, setUnlinkedOpen] = React.useState(false);
  const unlinkedRef = React.useRef<HTMLElement>(null);
  // The list opens under the counters, often below the edge of the panel.
  React.useEffect(() => {
    if (unlinkedOpen) unlinkedRef.current?.scrollIntoView?.({ block: "start" });
  }, [unlinkedOpen]);

  const missingThemeTokens = React.useMemo(() => {
    return document.tokens.filter((t) => {
      if (!t.modes) return false;
      const hasLight = t.modes.light !== undefined && t.modes.light !== null;
      const hasDark = t.modes.dark !== undefined && t.modes.dark !== null;
      return hasLight !== hasDark;
    });
  }, [document.tokens]);

  const openSection = (next: LibrarySection) => {
    setSection(next);
    setAside(false);
    setAllForm("values");
  };

  React.useEffect(() => {
    if (!wantedSection) return;
    openSection(wantedSection);
    onSectionShown?.();
  });

  const switchArtworkTheme = (theme: ArtworkTheme) => {
    if (theme === artworkTheme) return;
    runTokenCommand(
      setArtworkThemeCommand({ document, theme }),
      t(theme === "dark" ? "library.msg.themeDark" : "library.msg.themeLight"),
    );
  };

  const seedStarterLibrary = () => {
    const idPaletteBrand = createId();
    const idPaletteBgLight = createId();
    const idPaletteBgDark = createId();
    const idSurfaceBg = createId();
    const idBrandAccent = createId();
    const idBodyType = createId();
    const idSpaceMd = createId();
    const idRadiusCard = createId();
    const ops = [
      {
        kind: "CreateToken" as const,
        token: {
          id: idPaletteBrand,
          name: "palette.indigo",
          kind: { kind: "color" as const },
          value: { r: 88, g: 73, b: 213, a: 255 },
          alias: null,
        },
      },
      {
        kind: "CreateToken" as const,
        token: {
          id: idPaletteBgLight,
          name: "palette.snow",
          kind: { kind: "color" as const },
          value: { r: 248, g: 249, b: 252, a: 255 },
          alias: null,
        },
      },
      {
        kind: "CreateToken" as const,
        token: {
          id: idPaletteBgDark,
          name: "palette.ink",
          kind: { kind: "color" as const },
          value: { r: 24, g: 27, b: 37, a: 255 },
          alias: null,
        },
      },
      {
        kind: "CreateToken" as const,
        token: {
          id: idSurfaceBg,
          name: "surface.canvas",
          kind: { kind: "color" as const },
          value: { r: 248, g: 249, b: 252, a: 255 },
          alias: null,
          modes: {
            light: { alias: idPaletteBgLight.value },
            dark: { alias: idPaletteBgDark.value },
          },
        },
      },
      {
        kind: "CreateToken" as const,
        token: {
          id: idBrandAccent,
          name: "semantic.accent",
          kind: { kind: "color" as const },
          value: { r: 88, g: 73, b: 213, a: 255 },
          alias: idPaletteBrand,
          modes: {
            light: { r: 88, g: 73, b: 213, a: 255 },
            dark: { r: 178, g: 169, b: 255, a: 255 },
          },
        },
      },
      {
        kind: "CreateToken" as const,
        token: {
          id: idBodyType,
          name: "type.body",
          kind: { kind: "typography" as const },
          value: { font_family: "Inter", font_size: 14, line_height: 21, font_weight: 400 },
          alias: null,
        },
      },
      {
        kind: "CreateToken" as const,
        token: {
          id: idSpaceMd,
          name: "space.md",
          kind: { kind: "spacing" as const },
          value: 16,
          alias: null,
        },
      },
      {
        kind: "CreateToken" as const,
        token: {
          id: idRadiusCard,
          name: "radius.card",
          kind: { kind: "radius" as const },
          value: 12,
          alias: null,
        },
      },
    ];
    runTokenCommand(
      { ok: true, batch: { expected_revision: document.manifest.revision, operations: ops } },
      t("library.msg.seeded"),
    );
  };

  // Screen 44 helpers
  const loadColorForEdit = (token: Token) => {
    setColorEditId(token.id.value);
    setTokenTier(isTokenTier(token.tier) ? token.tier : "");
    setColorName(token.name);
    setColorAliasId(token.alias?.value ?? "");
    const lightRes = resolveToken(document.tokens, token.id, "light");
    const darkRes = resolveToken(document.tokens, token.id, "dark");
    setColorLightHex(
      lightRes.ok && lightRes.value.typed.kind === "color"
        ? hexCode(lightRes.value.typed.value)
        : "#5849D5",
    );
    const hasDark = token.modes?.dark !== undefined && token.modes?.dark !== null;
    setColorHasDarkMode(hasDark || Boolean(token.alias));
    setOwnDarkHex(
      !hasDark && !token.alias
        ? ""
        : darkRes.ok && darkRes.value.typed.kind === "color"
          ? hexCode(darkRes.value.typed.value)
          : "#B2A9FF",
    );
    setSelectedTokenId(token.id.value);
    setStatus(null);
    setFormLoads((count) => count + 1);
    openAside();
  };

  const resetColorForm = () => {
    setColorEditId(null);
    setTokenTier("");
    setColorName("");
    setColorLightHex("#5849D5");
    setOwnDarkHex("#B2A9FF");
    setColorHasDarkMode(true);
    setColorAliasId("");
  };

  const parsedLightColor = parseColorValue(colorLightHex);
  const parsedDarkColor = parseColorValue(colorDarkHex);

  const colorContrastPreview = React.useMemo(() => {
    let fgLight = parsedLightColor.ok ? parsedLightColor.value : null;
    let fgDark = colorHasDarkMode && parsedDarkColor.ok ? parsedDarkColor.value : fgLight;
    if (colorAliasId) {
      const target = colorTokens.find((t) => t.id.value === colorAliasId);
      if (target) {
        const l = resolveToken(document.tokens, target.id, "light");
        const d = resolveToken(document.tokens, target.id, "dark");
        if (l.ok && l.value.typed.kind === "color") fgLight = l.value.typed.value;
        if (d.ok && d.value.typed.kind === "color") fgDark = d.value.typed.value;
      }
    }
    const inBoth = (token: Token) => {
      const l = resolveToken(document.tokens, token.id, "light");
      const d = resolveToken(document.tokens, token.id, "dark");
      return {
        light: l.ok && l.value.typed.kind === "color" ? l.value.typed.value : null,
        dark: d.ok && d.value.typed.kind === "color" ? d.value.typed.value : null,
      };
    };
    // A colour like the canvas itself is a ground, and nobody writes on the canvas with it: what counts is the text on it.
    const texts = fgLight && evaluateColorContrast(fgLight, DEFAULT_BG_LIGHT).ratio < 1.5
      ? colorTokens.flatMap((token) => {
          const light = token.id.value === colorEditId ? null : inBoth(token).light;
          return light ? [{ token, ratio: evaluateColorContrast(light, fgLight!).ratio }] : [];
        })
      : [];
    const text = texts.length > 0 ? texts.reduce((best, next) => (next.ratio > best.ratio ? next : best)).token : null;
    const refTok = colorTokens.find((t) => t.id.value === contrastRefTokenId) ?? text;
    const other = refTok ? inBoth(refTok) : { light: null, dark: null };
    const pair = (own: ColorValue | null, against: ColorValue) => {
      if (!own) return null;
      const [fg, bg] = text ? [against, own] : [own, against];
      return { ...evaluateColorContrast(fg, bg), fg, bg };
    };
    return {
      ground: text?.name ?? null,
      light: pair(fgLight, other.light ?? DEFAULT_BG_LIGHT),
      dark: pair(fgDark, other.dark ?? DEFAULT_BG_DARK),
    };
  }, [
    colorAliasId,
    colorEditId,
    colorHasDarkMode,
    colorTokens,
    contrastRefTokenId,
    document.tokens,
    parsedDarkColor,
    parsedLightColor,
  ]);

  const submitColorToken = (event: React.FormEvent) => {
    event.preventDefault();
    const alias = colorAliasId ? { value: colorAliasId } : null;
    if (!alias && !parsedLightColor.ok) {
      report(t("library.colorLightInvalid"), true);
      return;
    }
    if (!alias && colorHasDarkMode && !parsedDarkColor.ok) {
      report(t("library.colorDarkInvalid"), true);
      return;
    }
    const baseValue = parsedLightColor.ok
      ? parsedLightColor.value
      : { r: 0, g: 0, b: 0, a: 255 };
    const modes = alias
      ? null
      : colorHasDarkMode && parsedDarkColor.ok
        ? { light: baseValue, dark: parsedDarkColor.value }
        : { light: baseValue };

    if (colorEditId) {
      const ok = runTokenCommand(
        updateTokenCommand({
          document,
          id: colorEditId,
          patch: {
            name: colorName,
            value: baseValue,
            alias,
            modes,
            tier: tokenTier || null,
          },
        }),
        t("library.msg.colorSaved", { name: colorName }),
      );
      if (ok) {
        if (!colorHasDarkMode) setOwnDarkHex("");
        setSelectedTokenId(colorEditId);
        setFormLoads((count) => count + 1);
      }
    } else {
      const built = createTokenCommand({
        document,
        name: colorName,
        kind: "color",
        value: baseValue,
        alias,
        modes,
        tier: tokenTier || null,
      });
      if (runTokenCommand(built, t("library.msg.colorCreated", { name: colorName })) && built.ok && built.tokenId) {
        if (!colorHasDarkMode) setOwnDarkHex("");
        setColorEditId(built.tokenId);
        setSelectedTokenId(built.tokenId);
        setFormLoads((count) => count + 1);
      }
    }
  };

  // Screen 45 helpers
  const loadTypoForEdit = (token: Token) => {
    setTypoEditId(token.id.value);
    setTokenTier(isTokenTier(token.tier) ? token.tier : "");
    setTypoName(token.name);
    setTypoAliasId(token.alias?.value ?? "");
    const res = resolveToken(document.tokens, token.id, artworkTheme);
    if (res.ok && res.value.typed.kind === "typography") {
      const v = res.value.typed.value;
      setTypoFamily(v.font_family);
      setTypoSize(formatLocaleNumber(v.font_size, locale));
      setTypoLineHeight(formatLocaleNumber(v.line_height, locale));
      setTypoWeight(String(v.font_weight));
      setTypoLetterSpacing(formatLocaleNumber(v.letter_spacing ?? 0, locale));
    }
    setSelectedTokenId(token.id.value);
    setStatus(null);
    setFormLoads((count) => count + 1);
    openAside();
  };

  const resetTypoForm = () => {
    setTypoEditId(null);
    setTokenTier("");
    setTypoName("");
    setTypoFamily("Inter");
    setTypoSize("16");
    setTypoLineHeight("24");
    setTypoWeight("500");
    setTypoLetterSpacing("0");
    setTypoAliasId("");
  };

  const submitTypoToken = (event: React.FormEvent) => {
    event.preventDefault();
    const alias = typoAliasId ? { value: typoAliasId } : null;
    const size = numberDraft(typoSize, locale);
    const lh = numberDraft(typoLineHeight, locale);
    const weight = numberDraft(typoWeight, locale);
    const ls = numberDraft(typoLetterSpacing, locale);
    const value: TypographyValue = {
      font_family: typoFamily.trim(),
      font_size: size,
      line_height: lh,
      font_weight: weight,
      ...(Number.isFinite(ls) && ls !== 0 ? { letter_spacing: ls } : {}),
    };
    if (typoEditId) {
      const ok = runTokenCommand(
        updateTokenCommand({
          document,
          id: typoEditId,
          patch: { name: typoName, value, alias, tier: tokenTier || null },
        }),
        t("library.msg.typoSaved", { name: typoName }),
      );
      if (ok) setFormLoads((count) => count + 1);
    } else {
      const built = createTokenCommand({
        document,
        name: typoName,
        kind: "typography",
        value,
        alias,
        tier: tokenTier || null,
      });
      if (runTokenCommand(built, t("library.msg.typoCreated", { name: typoName })) && built.ok && built.tokenId) {
        setTypoEditId(built.tokenId);
        setSelectedTokenId(built.tokenId);
        setFormLoads((count) => count + 1);
      }
    }
  };

  // Screen 46 helpers
  const loadMetricForEdit = (token: Token) => {
    setMetricEditId(token.id.value);
    setTokenTier(isTokenTier(token.tier) ? token.tier : "");
    setMetricKind(token.kind.kind === "radius" ? "radius" : "spacing");
    setMetricName(token.name);
    setMetricAliasId(token.alias?.value ?? "");
    const own = token.alias ? null : parseDimensionValue(token.value);
    if (own && own.ok) {
      // DS01: show the authored unit, not only the pixel result.
      setMetricUnit(own.value.unit === "rem" ? "rem" : "px");
      setMetricValue(formatLocaleNumber(own.value.value, locale));
    } else {
      setMetricUnit("px");
      const res = resolveToken(document.tokens, token.id, artworkTheme);
      if (res.ok && (res.value.typed.kind === "spacing" || res.value.typed.kind === "radius")) {
        setMetricValue(formatLocaleNumber(res.value.typed.value, locale));
      }
    }
    setSelectedTokenId(token.id.value);
    setStatus(null);
    setFormLoads((count) => count + 1);
    openAside();
  };

  const resetMetricForm = () => {
    setMetricEditId(null);
    setTokenTier("");
    setMetricUnit("px");
    setMetricName("");
    setMetricValue("16");
    setMetricAliasId("");
  };

  const submitMetricToken = (event: React.FormEvent) => {
    event.preventDefault();
    const alias = metricAliasId ? { value: metricAliasId } : null;
    const numeric = numberDraft(metricValue, locale);
    if (!alias && (!Number.isFinite(numeric) || numeric < 0)) {
      report(t("library.msg.negative"), true);
      return;
    }
    // DS01: rem is stored as an explicit {value, unit} dimension; px stays a plain number.
    const storedValue: unknown = alias ? 0 : metricUnit === "rem" ? { value: numeric, unit: "rem" } : numeric;
    if (metricEditId) {
      const ok = runTokenCommand(
        updateTokenCommand({
          document,
          id: metricEditId,
          patch: { name: metricName, value: storedValue, alias, tier: tokenTier || null },
        }),
        t("library.msg.tokenSaved", { name: metricName }),
      );
      if (ok) setFormLoads((count) => count + 1);
    } else {
      const built = createTokenCommand({
        document,
        name: metricName,
        kind: metricKind,
        value: storedValue,
        alias,
        tier: tokenTier || null,
      });
      if (runTokenCommand(built, t("library.msg.tokenCreated", { name: metricName })) && built.ok && built.tokenId) {
        setMetricEditId(built.tokenId);
        setSelectedTokenId(built.tokenId);
        setFormLoads((count) => count + 1);
      }
    }
  };

  /** A token that is in use is deleted after a question: what uses it keeps its look. */
  const [tokenToDelete, setTokenToDelete] = React.useState<{ id: string; name: string; uses: number } | null>(null);
  const askDeleteToken = (tokenId: string) => {
    const uses = tokenUseCount(document, { value: tokenId });
    // A token that a release uses cannot be deleted: there is nothing to ask, only to say.
    if (uses === 0 || releasedTokenPlaces(document, { value: tokenId }).length > 0) handleDeleteToken(tokenId);
    else setTokenToDelete({ id: tokenId, name: document.tokens.find((token) => token.id.value === tokenId)?.name ?? "", uses });
  };

  const handleDeleteToken = (tokenId: string) => {
    const detach = tokenToDelete?.id === tokenId;
    setTokenToDelete(null);
    const ok = runTokenCommand(
      deleteTokenCommand({ document, id: tokenId, detach }),
      t(detach ? "library.msg.detached" : "library.msg.deleted"),
    );
    if (ok) {
      const editing = colorEditId === tokenId || typoEditId === tokenId || metricEditId === tokenId || valueEditId === tokenId;
      if (selectedTokenId === tokenId) setSelectedTokenId(null);
      if (colorEditId === tokenId) resetColorForm();
      if (typoEditId === tokenId) resetTypoForm();
      if (metricEditId === tokenId) resetMetricForm();
      if (valueEditId === tokenId) setValueEditId(null);
      if (editing && aside) closeAsideAfterDelete();
    }
  };

  const bindSelectedNode = (property: BoundProperty, tokenId: string) => {
    if (!selectedNode) {
      report(t("library.msg.selectOne"), true);
      return;
    }
    runTokenCommand(
      bindNodeTokenCommand({
        document,
        pageId,
        nodeId: selectedNode.id.value,
        property,
        tokenId,
      }),
      t("library.msg.bound", { property: t(`library.property.${property}`), name: selectedNode.name }),
    );
  };

  const handleExportDtcg = () => {
    const exported = exportTokensToDtcg(document, {
      theme: artworkTheme,
      include_extensions: true,
    });
    setDtcgExportJson(JSON.stringify(exported.dtcg, null, 2));
    setDtcgExportWarnings(exported.warnings.map((w) => `[${w.code}] ${w.message}`));
  };

  const handleImportDtcg = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(dtcgImportText);
    } catch (cause) {
      setDtcgImportDiag([
        `[INVALID_JSON] ${cause instanceof Error ? cause.message : String(cause)}`,
      ]);
      return;
    }
    const res = importTokensFromDtcg(parsed);
    const msgs = [
      ...res.errors.map((e) => t("library.msg.dtcgError", { code: e.code, message: e.message })),
      ...res.warnings.map((w) => t("library.msg.dtcgWarning", { code: w.code, message: w.message })),
    ];
    setDtcgImportDiag(msgs);
    if (res.errors.length > 0 || res.tokens.length === 0) {
      report(t("library.msg.dtcgStopped"), true);
      return;
    }
    const existingIds = new Set(document.tokens.map((t) => t.id.value));
    const collections = joinCollections(document.token_collections ?? [], res.collections);
    const ops = [
      ...collections.operations,
      ...res.tokens
        .filter((t) => !existingIds.has(t.id.value))
        .map((token) => ({ kind: "CreateToken" as const, token: collections.place(token) })),
    ];
    if (ops.length === 0) {
      report(t("library.msg.dtcgAllExist"), false);
      return;
    }
    runTokenCommand(
      { ok: true, batch: { expected_revision: document.manifest.revision, operations: ops } },
      t("library.msg.dtcgImported", { count: ops.length }),
    );
  };

  /** What the engine draws the style of the form with; undefined: a family it does not have. */
  const askedWeight = numberDraft(typoWeight, locale) || 400;
  const typoFace = styleFace({ font_family: typoFamily, font_weight: askedWeight }, document.fonts);
  const otherWeight = typoFace !== undefined && typoFace.weight !== askedWeight;
  const shownFamily = styleFamilyName(typoFamily, document.fonts);
  /** Set: the style holds a name that is not drawn, and the typeface of that name is there. */
  const repairedFamily = typoFace ? undefined : styleFamilyValue(typoFamily, document.fonts);

  /** "a → b → a": the chain choosing `candidate` as the alias of `selfId` would close. */
  const cyclePath = (selfId: string, candidate: (typeof document.tokens)[number]): string => {
    const byId = new Map(document.tokens.map((token) => [token.id.value, token]));
    const self = byId.get(selfId);
    const names = [self?.name ?? selfId];
    const seen = new Set<string>();
    let current: typeof candidate | undefined = candidate;
    while (current && !seen.has(current.id.value)) {
      seen.add(current.id.value);
      names.push(current.name);
      if (current.id.value === selfId) break;
      current = current.alias ? byId.get(current.alias.value) : undefined;
    }
    return names.join(" → ");
  };

  const renderAliasOptions = (kind: TokenKind["kind"], selfId: string | null) => {
    return document.tokens
      .filter((tok) => tok.kind.kind === kind && tok.id.value !== selfId)
      .map((tok) => {
        const wouldCycle = selfId ? wouldCreateAliasCycle(document.tokens, { value: selfId }, tok.id) : false;
        return (
          <option key={tok.id.value} value={tok.id.value} disabled={wouldCycle}>
            {tok.name}
            {wouldCycle && selfId ? `${t("library.aliasCycle")}: ${cyclePath(selfId, tok)}` : ""}
          </option>
        );
      });
  };

  const renderTierSelect = (id: string) => (
    <>
      <label htmlFor={id}>{t("library.tier.label")}</label>
      <select
        id={id}
        className="lh-inspector-input"
        value={tokenTier}
        onChange={(e) => setTokenTier(e.currentTarget.value as TokenTier | "")}
      >
        <option value="">{t("library.tier.unclassified")}</option>
        {TOKEN_TIERS.map((tier) => (
          <option key={tier} value={tier}>
            {t(`library.tier.${tier}` as MessageKey)}
          </option>
        ))}
      </select>
    </>
  );

  /** What a row says about a token: its value in the theme of the artwork, and how it looks. */
  const shownValue = (token: Token): { text: string; detail?: string; swatches?: React.ReactNode } => {
    const resolved = resolveToken(document.tokens, token.id, artworkTheme);
    if (token.kind.kind === "color") {
      const hex = resolved.ok && resolved.value.typed.kind === "color" ? hexCode(resolved.value.typed.value) : t("library.noValue");
      return { text: `${hex}${token.alias ? t("library.aliasSuffix") : ""}`, swatches: <TokenSwatches tokens={document.tokens} token={token} /> };
    }
    if (!resolved.ok) return { text: token.kind.kind === "typography" ? t("library.invalid") : "?" };
    const typed = resolved.value.typed;
    if (typed.kind === "typography") {
      const { font_family, font_size, font_weight, line_height } = typed.value;
      return { text: `${formatLocaleNumber(font_size, locale)}/${formatLocaleNumber(line_height, locale)}`, detail: `${styleFamilyName(font_family, document.fonts)} ${font_weight}`, swatches: <TypeSample family={font_family} weight={font_weight} fonts={document.fonts} /> };
    }
    if (typed.kind !== "spacing" && typed.kind !== "radius") return { text: "?" };
    const authored = token.alias ? null : parseDimensionValue(token.value);
    return {
      text: authored?.ok && authored.value.unit === "rem" ? `${formatLocaleNumber(authored.value.value, locale)} rem = ${formatLocaleNumber(typed.value, locale)} px` : `${formatLocaleNumber(typed.value, locale)} px`,
      swatches: <MetricSample kind={typed.kind} px={typed.value} />,
    };
  };

  /** An empty section shows what belongs there, and one press puts it in. */
  const example = (about: MessageKey, items: readonly ExampleToken[]) => {
    const tokens: Token[] = items.map(({ name, kind, value }) => ({ id: createId(), name: t(name), kind: { kind }, value, alias: null }) as Token);
    return (
      <>
        <p className="lh-inspector-hint">{t(about)}</p>
        <div className="lh-library-example">
          <ul>
            {items.map(({ name, value }, index) => (
              <li key={name}>
                {typeof value === "number" ? <MetricSample kind={items[index]!.kind as "spacing" | "radius"} px={value} /> : <TypeSample family={value.font_family} weight={value.font_weight} />}
                <span className="lh-library-text">
                  <span className="lh-library-name">{t(name)}</span>
                  <span className="lh-library-meta">{typeof value === "number" ? `${value} px` : `${value.font_size}/${value.line_height}`}</span>
                </span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="lh-library-add"
            onClick={() =>
              runTokenCommand(
                { ok: true, batch: { expected_revision: document.manifest.revision, operations: tokens.map((token) => ({ kind: "CreateToken" as const, token })) } },
                t("library.msg.exampleAdded"),
              )
            }
          >
            <Plus size={15} aria-hidden="true" />
            {t("library.example.add")}
          </button>
        </div>
      </>
    );
  };

  /** A token in the overview opens under its row: where it is used, and the way to its form. */
  /** The colours under the names of their groups, the same in the overview and in their section. */
  const colorGroups = (row: (token: Token, group: string) => React.ReactNode) =>
    colorCollections.map(([collection, tokens]) => (
      <React.Fragment key={collection}>
        {colorCollections.length > 1 || collection ? (
          <h4 className="lh-inspector-group-label" data-color-collection={collection}>
            {collection || t("library.color.noCollection")}
          </h4>
        ) : null}
        <ul className="lh-library-list" aria-label={collection || t("library.color.noCollection")}>
          {tokens.map((token) => row(token, collection))}
        </ul>
      </React.Fragment>
    ));

  const overviewRow = (token: Token, group?: string) => {
    const usage = storedTokenUsage(document, token.id);
    const open = selectedTokenId === token.id.value;
    const { text, detail, swatches } = shownValue(token);
    return (
      <React.Fragment key={token.id.value}>
        <TokenRow
          name={token.name}
          group={group}
          value={text}
          detail={detail}
          about={token.description}
          uses={t("library.refs", { count: usage.aliased_by.length + usage.node_bindings.length })}
          active={open}
          expanded={open}
          onOpen={() => setSelectedTokenId(open ? null : token.id.value)}
        >
          {swatches}
        </TokenRow>
        {open ? (
          <li className="lh-library-usage">
            <p>{t("library.usageCounts", { aliases: usage.aliased_by.length, layers: usage.node_bindings.length })}</p>
            {usage.node_bindings.length > 0 ? (
              <ul>
                {usage.node_bindings.map((ref) => (
                  <li key={`${ref.node_id.value}-${ref.property}`}>
                    {document.manifest.pages.flatMap((page) => page.nodes).filter((node) => node.id.value === ref.node_id.value).map((node) => layerLabel(node.name))[0] ?? t("library.inComponent")}
                    {ref.baseline_grid ? ` – ${t("inspector.baselineGroup")}` : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <button
              type="button"
              className="lh-inspector-button"
              onClick={() => {
                if (token.kind.kind === "color") {
                  setSection("colors");
                  loadColorForEdit(token);
                } else if (token.kind.kind === "typography") {
                  setSection("typography");
                  loadTypoForEdit(token);
                } else {
                  setSection("spacing");
                  loadMetricForEdit(token);
                }
              }}
            >
              {t("library.editToken")}
            </button>
          </li>
        ) : null}
      </React.Fragment>
    );
  };

  const statusLine = status ? (
    <p className={`lh-inspector-status lh-inspector-status--${status.isError ? "error" : "done"}`} role={status.isError ? "alert" : "status"}>
      {status.text}
    </p>
  ) : null;

  /** The token whose form is open: what was said about saving it stands in the form, under the button that did it. */
  const formSection = section === "values" ? allForm : section;
  const editedToken = formSection === "colors" ? colorEditId : formSection === "typography" ? typoEditId : formSection === "spacing" ? metricEditId : formSection === "values" ? valueEditId : null;
  const form = JSON.stringify([
    tokenTier,
    ...(formSection === "colors"
      ? [colorName, colorLightHex, colorHasDarkMode, colorHasDarkMode ? colorDarkHex : "", colorAliasId]
      : formSection === "typography"
        ? [typoName, typoAliasId, ...(typoAliasId ? [] : [typoFamily, typoSize, typoLineHeight, typoWeight, typoLetterSpacing])]
        : [metricName, metricAliasId, ...(metricAliasId ? [] : [metricValue, metricUnit])]),
  ]);
  // What is changed under the form, and saved by itself, is not the form's to save.
  const storedToken = editedToken
    ? JSON.stringify(document.tokens.find((token) => token.id.value === editedToken) ?? null, (key, value: unknown) => (key === "description" || key === "scopes" || key === "collection" ? undefined : value))
    : "";
  if (clean.load !== formLoads) setClean({ load: formLoads, form, token: storedToken });
  // An undo changes the token under the open form: then the form can be saved again.
  const unchanged = editedToken !== null && clean.form === form && clean.token === storedToken;
  const statusInForm = editorHost ? aside && (formSection === "colors" || formSection === "typography" || formSection === "spacing" || formSection === "values") : editedToken !== null;
  const formActions = (editing: string | null, save: string, onNew: () => void) => (
    <>
      <div className="lh-inspector-actions">
        {/* Switched off under the focus, after it has saved, the button would leave the focus on nothing: until the
            focus moves on it only says so. */}
        <button
          type="submit"
          className="lh-inspector-button lh-inspector-button--primary"
          disabled={unchanged && !saveFocused}
          aria-disabled={unchanged || undefined}
          title={unchanged ? t("library.nothingToSave") : undefined}
          onFocus={() => setSaveFocused(true)}
          onBlur={() => setSaveFocused(false)}
          onClick={(event) => {
            if (unchanged) event.preventDefault();
          }}
        >
          {save}
        </button>
        {editing && !editorHost ? (
          <button type="button" className="lh-inspector-button" onClick={onNew}>
            {t("library.new")}
          </button>
        ) : null}
      </div>
      {statusInForm ? statusLine : null}
      {editing ? (
        <div className="lh-library-delete">
          <button type="button" className="lh-inspector-button lh-inspector-button--danger" onClick={() => askDeleteToken(editing)}>
            {t("sections.delete")}
          </button>
        </div>
      ) : null}
    </>
  );

  /** The form of one kind of token: in the panel on the other side when there is one, else under the list. */
  const editor = (editing: string | null, titles: { edit: string; fresh: string }, onNew: () => void, form: React.ReactNode, part: EditorPart = "both") => {
    const title = editing !== null ? titles.edit : titles.fresh;
    const token = editing === null ? undefined : document.tokens.find((other) => other.id.value === editing);
    // Nothing is previewed on the canvas here: a colour of the form is stored only with the form.
    const quiet = (
      <LiveEditContext.Provider value={null}>
        {form}
        {token ? <TokenMore key={token.id.value} document={document} token={token} run={runTokenCommand} onShowLayers={onSelectionChange ?? null} pageId={pageId} /> : null}
      </LiveEditContext.Provider>
    );
    if (!editorHost) {
      return (
        <LibraryEditor title={title} open={editing !== null}>
          {quiet}
        </LibraryEditor>
      );
    }
    return (
      <>
        {part === "form" ? null : (
          <button
            type="button"
            className="lh-library-add"
            onClick={() => {
              onNew();
              openAside();
            }}
          >
            <Plus size={15} aria-hidden="true" />
            {titles.fresh}
          </button>
        )}
        {aside && part !== "button" ? (
          <LibraryAside host={editorHost} title={title} itemId={editing} status={null} onClose={closeAside}>
            {quiet}
          </LibraryAside>
        ) : null}
      </>
    );
  };

  const colorEditor = (part: EditorPart) =>
    editor(
      colorEditId,
      { edit: t("library.color.edit"), fresh: t("library.color.new") },
      resetColorForm,
      <form className="lh-library-form" onSubmit={submitColorToken}>
        <label htmlFor={`${idPrefix}-color-name`}>{t("library.color.name")}</label>
        <input
          id={`${idPrefix}-color-name`}
          className="lh-inspector-input"
          value={colorName}
          onChange={(e) => setColorName(e.currentTarget.value)}
          placeholder={t("library.color.namePlaceholder")}
        />
        <p className="lh-inspector-hint">{t("library.color.collectionHint")}</p>
        <label htmlFor={`${idPrefix}-color-alias`}>{t("library.color.alias")}</label>
        <select
          id={`${idPrefix}-color-alias`}
          className="lh-inspector-input"
          value={colorAliasId}
          onChange={(e) => setColorAliasId(e.currentTarget.value)}
        >
          <option value="">{t("library.noAlias")}</option>
          {renderAliasOptions("color", colorEditId)}
        </select>
        {renderTierSelect(`${idPrefix}-color-tier`)}
        {!colorAliasId && (
          <>
            <div className="lh-inspector-grid">
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-color-light`}>{t("library.lightHex")}</label>
                <ColourField
                  id={`${idPrefix}-color-light`}
                  name={t("library.lightHex")}
                  value={parsedLightColor.ok ? parsedLightColor.value : null}
                  alphaInCode
                  text={colorLightHex}
                  onText={setColorLightHex}
                  onChange={(colour) => setColorLightHex(hexCode(colour))}
                />
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-color-dark`}>{t("library.darkHex")}</label>
                <ColourField
                  id={`${idPrefix}-color-dark`}
                  name={t("library.darkHex")}
                  value={parsedDarkColor.ok ? parsedDarkColor.value : null}
                  alphaInCode
                  disabled={!colorHasDarkMode}
                  text={colorDarkHex}
                  onText={setOwnDarkHex}
                  onChange={(colour) => setOwnDarkHex(hexCode(colour))}
                />
              </div>
            </div>
            <label className="lh-library-check">
              <input
                type="checkbox"
                checked={colorHasDarkMode}
                onChange={(e) => {
                  setColorHasDarkMode(e.currentTarget.checked);
                  if (e.currentTarget.checked && !ownDarkHex) setOwnDarkHex(colorLightHex);
                }}
              />
              {t("library.separateDark")}
            </label>
            {!colorHasDarkMode && (
              <p className="lh-library-warning">
                {t("library.noDarkMode")}
              </p>
            )}
          </>
        )}

        <div className="lh-library-contrast" data-testid="color-contrast-preview">
          <label htmlFor={`${idPrefix}-contrast-bg`}>{t("library.contrast.label")}</label>
          <select
            id={`${idPrefix}-contrast-bg`}
            className="lh-inspector-input"
            value={contrastRefTokenId}
            onChange={(e) => setContrastRefTokenId(e.currentTarget.value)}
          >
            <option value="">{colorContrastPreview.ground ? t("library.contrast.ground", { name: colorContrastPreview.ground }) : t("library.contrast.default")}</option>
            {colorTokens.map((t) => (
              <option key={t.id.value} value={t.id.value}>
                {t.name}
              </option>
            ))}
          </select>
          <ul className="lh-contrast-results" aria-label={t(colorContrastPreview.ground ? "library.contrast.groundResults" : "library.contrast.results")}>
            {(["light", "dark"] as const).map((theme) => {
              const found = colorContrastPreview[theme];
              if (!found) return null;
              const low = found.ratio < 4.5;
              const Mark = low ? TriangleAlert : CircleCheck;
              return (
                <li key={theme} data-low={low || undefined}>
                  <span className="lh-contrast-sample" aria-hidden="true" style={{ color: hexCode(found.fg), background: hexCode(found.bg) }}>Aa</span>
                  <span>{t(theme === "light" ? "library.lightHex" : "library.darkHex")}</span>
                  <bdi>{formatLocaleNumber(Math.round(found.ratio * 100) / 100, locale)}:1</bdi>
                  <strong>
                    <Mark size={13} aria-hidden="true" />
                    {!low ? t("library.contrast.enough", { level: found.level }) : t(found.level === "Low" ? "library.contrast.low" : "library.contrast.large")}
                  </strong>
                </li>
              );
            })}
          </ul>
          {(["light", "dark"] as const).some((theme) => (colorContrastPreview[theme]?.ratio ?? 21) < 4.5) ? (
            <p className="lh-inspector-hint" role="status">
              {t(colorContrastPreview.ground ? "library.contrast.groundWarning" : "library.contrast.warning")}
            </p>
          ) : null}
        </div>

        {formActions(colorEditId, colorEditId ? t("library.color.save") : t("library.color.create"), resetColorForm)}
      </form>,
      part,
    );

  const typoEditor = (part: EditorPart) =>
    editor(
      typoEditId,
      { edit: t("library.typo.edit"), fresh: t("library.typo.new") },
      resetTypoForm,
      <form className="lh-library-form" onSubmit={submitTypoToken}>
        <label htmlFor={`${idPrefix}-typo-name`}>{t("library.typo.name")}</label>
        <input
          id={`${idPrefix}-typo-name`}
          className="lh-inspector-input"
          value={typoName}
          onChange={(e) => setTypoName(e.currentTarget.value)}
        />
        <label htmlFor={`${idPrefix}-typo-alias`}>{t("library.typo.alias")}</label>
        <select
          id={`${idPrefix}-typo-alias`}
          className="lh-inspector-input"
          value={typoAliasId}
          onChange={(e) => setTypoAliasId(e.currentTarget.value)}
        >
          <option value="">{t("library.noAlias")}</option>
          {renderAliasOptions("typography", typoEditId)}
        </select>
        {renderTierSelect(`${idPrefix}-typo-tier`)}
        {!typoAliasId && (
          <>
            <label htmlFor={`${idPrefix}-typo-family`}>{t("library.typo.family")}</label>
            <input
              id={`${idPrefix}-typo-family`}
              className="lh-inspector-input"
              value={shownFamily}
              list={`${idPrefix}-typo-families`}
              onChange={(e) => setTypoFamily(styleFamilyValue(e.currentTarget.value, document.fonts))}
            />
            <datalist id={`${idPrefix}-typo-families`}>
              {allFamilies(document.fonts).map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            {repairedFamily !== undefined && repairedFamily !== typoFamily ? (
              <>
                <p className="lh-library-warning" role="status">
                  {t("library.typo.undrawnName", { family: styleFamilyName(repairedFamily) })}
                </p>
                <Button type="button" variant="ghost" onClick={() => setTypoFamily(repairedFamily)}>
                  {t("library.typo.useFamily", { family: styleFamilyName(repairedFamily) })}
                </Button>
              </>
            ) : !typoFace && typoFamily.trim().length > 0 ? (
              <p className="lh-library-warning" role="status">
                {t("library.typo.missingFont", { family: shownFamily })}
              </p>
            ) : null}
            <div className="lh-inspector-grid">
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-typo-size`}>{t("library.typo.size")}</label>
                <LocaleNumberInput
                  id={`${idPrefix}-typo-size`}
                  className="lh-inspector-input"
                  value={typoSize}
                  onChange={setTypoSize}
                />
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-typo-lh`}>{t("library.typo.lineHeight")}</label>
                <LocaleNumberInput
                  id={`${idPrefix}-typo-lh`}
                  className="lh-inspector-input"
                  value={typoLineHeight}
                  onChange={setTypoLineHeight}
                />
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-typo-weight`}>{t("library.typo.weight")}</label>
                <LocaleNumberInput
                  id={`${idPrefix}-typo-weight`}
                  className="lh-inspector-input"
                  value={typoWeight}
                  onChange={setTypoWeight}
                  aria-describedby={otherWeight ? `${idPrefix}-typo-weight-drawn` : undefined}
                />
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-typo-ls`}>{t("library.typo.letterSpacing")}</label>
                <LocaleNumberInput
                  id={`${idPrefix}-typo-ls`}
                  className="lh-inspector-input"
                  value={typoLetterSpacing}
                  onChange={setTypoLetterSpacing}
                />
              </div>
            </div>
            {otherWeight ? (
              <p id={`${idPrefix}-typo-weight-drawn`} className="lh-inspector-hint">
                {t("library.typo.nearestWeight", {
                  font: `${typoFace.family} ${familyFaces(typoFace.family, document.fonts).find((face) => face.weight === typoFace.weight)?.style ?? typoFace.weight}`,
                  weight: typoFace.weight,
                })}
              </p>
            ) : null}
            <div
              className="lh-library-type-preview"
              style={{
                ...styleSampleFont(typoFamily || "Inter", askedWeight, document.fonts),
                fontSize: `${Math.max(10, Math.min(40, numberDraft(typoSize, locale) || 14))}px`,
                lineHeight: `${Math.max(12, Math.min(56, numberDraft(typoLineHeight, locale) || 21))}px`,
                fontWeight: typoFace?.weight ?? 400,
                letterSpacing: `${numberDraft(typoLetterSpacing, locale) || 0}px`,
              }}
            >
              {t("library.typo.preview")}
            </div>
          </>
        )}
        {formActions(typoEditId, typoEditId ? t("library.typo.save") : t("library.typo.create"), resetTypoForm)}
      </form>,
      part,
    );

  const metricEditor = (part: EditorPart) =>
    editor(
      metricEditId,
      { edit: t("library.metric.edit"), fresh: t("library.metric.new") },
      resetMetricForm,
      <form className="lh-library-form" onSubmit={submitMetricToken}>
        <label htmlFor={`${idPrefix}-metric-kind`}>{t("library.metric.kind")}</label>
        <select
          id={`${idPrefix}-metric-kind`}
          className="lh-inspector-input"
          disabled={Boolean(metricEditId)}
          value={metricKind}
          onChange={(e) => {
            setMetricKind(e.currentTarget.value as "spacing" | "radius");
            setMetricAliasId("");
          }}
        >
          <option value="spacing">{t("library.metric.spacing")}</option>
          <option value="radius">{t("library.metric.radius")}</option>
        </select>
        <label htmlFor={`${idPrefix}-metric-name`}>{t("library.metric.name")}</label>
        <input
          id={`${idPrefix}-metric-name`}
          className="lh-inspector-input"
          value={metricName}
          onChange={(e) => setMetricName(e.currentTarget.value)}
        />
        <label htmlFor={`${idPrefix}-metric-alias`}>{t("library.metric.alias")}</label>
        <select
          id={`${idPrefix}-metric-alias`}
          className="lh-inspector-input"
          value={metricAliasId}
          onChange={(e) => setMetricAliasId(e.currentTarget.value)}
        >
          <option value="">{t("library.noAlias")}</option>
          {renderAliasOptions(metricKind, metricEditId)}
        </select>
        {renderTierSelect(`${idPrefix}-metric-tier`)}
        {!metricAliasId && (
          <>
            <label htmlFor={`${idPrefix}-metric-value`}>{t("library.metric.value")}</label>
            <LocaleNumberInput
              id={`${idPrefix}-metric-value`}
              className="lh-inspector-input"
              value={metricValue}
              onChange={setMetricValue}
            />
            <label htmlFor={`${idPrefix}-metric-unit`}>{t("library.metric.unit")}</label>
            <select
              id={`${idPrefix}-metric-unit`}
              className="lh-inspector-input"
              value={metricUnit}
              onChange={(e) => setMetricUnit(e.currentTarget.value as "px" | "rem")}
            >
              <option value="px">px</option>
              <option value="rem">{t("library.metric.unitRem")}</option>
            </select>
          </>
        )}
        {formActions(metricEditId, metricEditId ? t("library.metric.save") : t("library.metric.create"), resetMetricForm)}
      </form>,
      part,
    );

  /** A row of the list of all tokens: the form of its kind. */
  const openFromAll = (token: Token, loadValue: (token: Token) => void) => {
    const kind = token.kind.kind;
    if (kind === "color") {
      setAllForm("colors");
      loadColorForEdit(token);
    } else if (kind === "typography") {
      setAllForm("typography");
      loadTypoForEdit(token);
    } else if (kind === "spacing" || kind === "radius") {
      setAllForm("spacing");
      loadMetricForEdit(token);
    } else {
      setAllForm("values");
      loadValue(token);
    }
  };

  /** The layers that show the token that is about to be deleted, and those of them on the open page. */
  const usedBy = tokenToDelete ? layersUsing(document, tokenToDelete.id) : [];
  const usedHere = usedBy.filter((use) => use.pageId === pageId).map((use) => use.nodeId);
  const notes = tokenDeletionNotes(document, tokenToDelete ? [tokenToDelete.id] : []);

  const [, sectionLabel] = LIBRARY_SECTIONS.find(([key]) => key === section)!;
  const sectionNameId = `${idPrefix}-section`;

  // The question about deleting a token stands beside the list, not in it: in a narrow window the list is hidden
  // while the form lies over it (index.css), and a dialog inside it would be hidden too.
  return (
    <>
    <div className="lh-library" data-testid="library-panel">
      <div className="lh-library-head">
      {/* One list of the sections: the whole panel is left for what is in them. */}
      <div className="lh-library-pick">
        <select
          ref={sectionList}
          className="lh-library-pick-list"
          aria-label={t("library.sectionAria")}
          aria-controls={`${idPrefix}-panel-${section}`}
          value={section}
          data-testid="library-section"
          onChange={(event) => openSection(event.currentTarget.value as LibrarySection)}
        >
          {/* Saved styles are listed once there is one. */}
          {LIBRARY_SECTIONS.filter(([key]) => (key !== "icons" || icons) && (key !== "styles" || section === "styles" || (document.styles?.length ?? 0) > 0)).map(([key, labelKey]) => (
            <option key={key} value={key}>{t(labelKey)}</option>
          ))}
        </select>
        <span id={sectionNameId} hidden>{t(sectionLabel)}</span>
      </div>
      {/* What the values and the pictures below are shown in: here only for the sections that show some. It is not one of them. */}
      {section === "overview" || section === "components" || section === "colors" || section === "values" ? (
        <div className="lh-library-theme">
          <div className="lh-library-segmented" role="group" aria-label={t("library.artworkThemeAria")} data-testid="artwork-theme-switcher">
              {(
                [
                  ["light", "library.artworkLight", Sun],
                  ["dark", "library.artworkDark", Moon],
                ] as const
              ).map(([theme, label, Icon]) => (
                <button
                  key={theme}
                  type="button"
                  className={`lh-library-seg ${artworkTheme === theme ? "lh-library-seg--active" : ""}`}
                  aria-pressed={artworkTheme === theme}
                  title={t(label)}
                  onClick={() => switchArtworkTheme(theme)}
                >
                  <Icon size={14} aria-hidden="true" />
                  <span className="lh-sr-only">{t(label)}</span>
                </button>
              ))}
          </div>
        </div>
      ) : null}
      </div>

      {section === "overview" && (
        <div
          id={`${idPrefix}-panel-overview`}
          className="lh-library-section"
          role="region"
          aria-labelledby={sectionNameId}
        >
          <h3>{t("library.overview.title")}</h3>
          {document.tokens.length === 0 ? (
            <div className="lh-library-empty">
              <p className="lh-inspector-hint">
                {t("library.empty")}
              </p>
              <button
                type="button"
                className="lh-inspector-button"
                onClick={seedStarterLibrary}
              >
                {t("library.seed")}
              </button>
            </div>
          ) : null}
          <div className="lh-library-stats" data-testid="library-overview-counts">
            {icons ? (
              <section aria-label={t("library.tab.icons")}>
                <h4>
                  <button type="button" className="lh-library-open" data-testid="library-open-icons" title={t("library.openSection")} onClick={() => openSection("icons")}>
                    <span>{t("library.tab.icons")}</span>
                    <ChevronRight size={13} aria-hidden="true" />
                  </button>
                </h4>
              </section>
            ) : null}
            {document.components.length > 0 ? (
              <section aria-label={t("library.tab.components")}>
                <h4>
                  <button type="button" className="lh-library-open" title={t("library.openSection")} onClick={() => openSection("components")}>
                    <span>{t("library.tab.components")}</span>
                    <strong>{document.components.length}</strong>
                    <ChevronRight size={13} aria-hidden="true" />
                  </button>
                </h4>
                <LibraryComponentCards
                  document={document}
                  loadRenderer={loadRenderer}
                  assetUrls={assetUrls}
                  onOpen={(id) => {
                    setComponentId(id);
                    openSection("components");
                    if (id) openAside();
                  }}
                />
              </section>
            ) : null}
            {(
              [
                ["library.colorTokens", colorTokens, "colors"],
                ["library.typographyTokens", typoTokens, "typography"],
                ["library.spacingTokens", spacingTokens, "spacing"],
                ["library.radiusTokens", radiusTokens, "spacing"],
              ] as const
            ).filter(([, tokens]) => tokens.length > 0).map(([label, tokens, key]) => (
              <section key={label} aria-label={t(label)}>
                <h4>
                  <button type="button" className="lh-library-open" title={t("library.openSection")} onClick={() => openSection(key)}>
                    <span>{t(label)}</span>
                    <strong>{tokens.length}</strong>
                    <ChevronRight size={13} aria-hidden="true" />
                  </button>
                </h4>
                {tokens === colorTokens ? (
                  <>
                    <SwatchLegend />
                    {colorGroups((token, group) => overviewRow(token, group))}
                  </>
                ) : (
                  <ul className="lh-library-list" aria-label={t(label)}>
                    {tokens.map((token) => overviewRow(token))}
                  </ul>
                )}
              </section>
            ))}
            <button
              type="button"
              className="lh-library-open"
              title={unlinkedLayers > 0 ? t("library.unlinked.open") : undefined}
              aria-expanded={unlinkedOpen}
              aria-controls={unlinkedOpen ? `${idPrefix}-unlinked` : undefined}
              disabled={unlinkedLayers === 0}
              onClick={() => setUnlinkedOpen((open) => !open)}
            >
              <span>{t("library.unlinkedStyles")}</span>
              <strong>{unlinkedLayers}</strong>
              {unlinkedLayers > 0 ? <ChevronRight size={13} aria-hidden="true" /> : null}
            </button>
          </div>

          {unlinkedOpen && unlinked.length > 0 ? (
            <section ref={unlinkedRef} id={`${idPrefix}-unlinked`} className="lh-library-unlinked" aria-label={t("library.unlinked.title")} data-testid="unlinked-colors">
              <h4>{t("library.unlinked.title")}</h4>
              <p className="lh-inspector-hint">{t("library.unlinked.body")}</p>
              <ul className="lh-library-list">
                {unlinked.map((entry) => {
                  const here = entry.layers.filter((layer) => layer.pageId === pageId);
                  const pages = [...new Set(entry.layers.filter((layer) => layer.pageId !== pageId).map((layer) => layer.pageName))];
                  const linkable = entry.layers.filter((layer) => layer.linkable).length;
                  return (
                    <li key={entry.hex} data-testid="unlinked-color" data-hex={entry.hex}>
                      <span className="lh-library-unlinked-name">
                        <span className="lh-library-swatch" style={{ backgroundColor: entry.hex }} aria-hidden="true" />
                        <strong>{entry.hex}</strong>
                        <span className="lh-library-meta">{t("library.unlinked.layers", { count: entry.layers.length })}</span>
                      </span>
                      {pages.length > 0 ? <span className="lh-inspector-hint">{t("library.unlinked.otherPages", { pages: pages.map(pageWord).join(", ") })}</span> : null}
                      {linkable < entry.layers.length ? <span className="lh-inspector-hint">{t("library.unlinked.kept", { count: entry.layers.length - linkable })}</span> : null}
                      <span className="lh-library-unlinked-actions">
                        <button
                          type="button"
                          className="lh-inspector-button"
                          disabled={here.length === 0 || !onSelectionChange}
                          aria-label={t("library.unlinked.selectAria", { color: entry.hex })}
                          onClick={() => {
                            onSelectionChange?.(here.map((layer) => layer.id));
                            report(t("library.unlinked.selected", { count: here.length }), false);
                          }}
                        >
                          {t("library.unlinked.select")}
                        </button>
                        <button
                          type="button"
                          className="lh-inspector-button"
                          disabled={linkable === 0}
                          aria-label={entry.token ? t("library.unlinked.linkAria", { color: entry.hex, token: entry.token.name }) : t("library.unlinked.createAria", { color: entry.hex })}
                          onClick={() => {
                            const command = linkColorCommand(document, entry);
                            if (!command) return;
                            runTokenCommand({ ok: true, batch: command.batch }, t("library.unlinked.linked", { count: command.count, token: command.tokenName }));
                          }}
                        >
                          {entry.token ? t("library.unlinked.link", { token: entry.token.name }) : t("library.unlinked.create")}
                        </button>
                        {onReplaceColor ? (
                          <button type="button" className="lh-inspector-button" aria-label={t("library.replaceColorAria", { color: entry.hex })} onClick={() => onReplaceColor(entry.color)}>
                            {t("library.replaceColor")}
                          </button>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {missingThemeTokens.length > 0 && (
            <p className="lh-library-warning" role="status">
              {t("library.missingMode", { count: missingThemeTokens.length, names: missingThemeTokens.map((tok) => tok.name).join(", ") })}
            </p>
          )}

          <details className="lh-library-dtcg" data-testid="library-exchange">
            <summary>{t("library.dtcg.title")}</summary>
            <div className="lh-inspector-actions">
              <button type="button" className="lh-inspector-button" onClick={handleExportDtcg}>
                {t("library.dtcg.export", { theme: t(artworkTheme === "dark" ? "prefs.value.dark" : "prefs.value.light") })}
              </button>
            </div>
            {dtcgExportWarnings.length > 0 && (
              <ul className="lh-library-warnings" aria-label={t("library.dtcg.warningsAria")}>
                {dtcgExportWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
            {dtcgExportJson && (
              <textarea
                aria-label={t("library.dtcg.exportedAria")}
                className="lh-inspector-textarea"
                rows={6}
                readOnly
                value={dtcgExportJson}
              />
            )}
            <label htmlFor={`${idPrefix}-dtcg-import`}>{t("library.dtcg.importLabel")}</label>
            <textarea
              id={`${idPrefix}-dtcg-import`}
              className="lh-inspector-textarea"
              rows={3}
              placeholder='{"color":{"brand":{"$type":"color","$value":"#5849d5"}}}'
              value={dtcgImportText}
              onChange={(e) => setDtcgImportText(e.currentTarget.value)}
            />
            <button
              type="button"
              className="lh-inspector-button"
              disabled={dtcgImportText.trim().length === 0}
              onClick={handleImportDtcg}
            >
              {t("library.dtcg.import")}
            </button>
            {dtcgImportDiag.length > 0 && (
              <ul className="lh-library-warnings">
                {dtcgImportDiag.map((d, idx) => (
                  <li key={idx}>{d}</li>
                ))}
              </ul>
            )}
          </details>
        </div>
      )}

      {section === "colors" && (
        <div
          id={`${idPrefix}-panel-colors`}
          className="lh-library-section"
          role="region"
          aria-labelledby={sectionNameId}
        >
          <h3>{t("library.colorTokens")}</h3>
          {onReplaceColor ? (
            <button type="button" className="lh-inspector-button" onClick={() => onReplaceColor(null)}>
              {t("library.replaceColor")}
            </button>
          ) : null}
          {colorTokens.length === 0 ? <p className="lh-inspector-hint">{t("library.color.about")}</p> : <SwatchLegend />}
          {colorGroups((token, group) => {
            const { text, swatches } = shownValue(token);
            return (
              <TokenRow
                key={token.id.value}
                name={token.name}
                group={group}
                value={text}
                about={token.description}
                uses={t("library.refs", { count: storedTokenUsage(document, token.id).node_bindings.length })}
                active={colorEditId === token.id.value}
                onOpen={() => loadColorForEdit(token)}
                bind={selectedNode ? { label: t("library.bindFill"), onBind: () => bindSelectedNode("fill", token.id.value) } : null}
              >
                {swatches}
              </TokenRow>
            );
          })}

          {colorEditor("both")}
        </div>
      )}

      {section === "typography" && (
        <div
          id={`${idPrefix}-panel-typography`}
          className="lh-library-section"
          role="region"
          aria-labelledby={sectionNameId}
        >
          <h3>{t("library.typographyTokens")}</h3>
          {typoTokens.length === 0 ? example("library.typo.about", EXAMPLE_STYLES) : null}
          <ul className="lh-library-list">
            {typoTokens.map((token) => {
              const { text, detail, swatches } = shownValue(token);
              const usage = storedTokenUsage(document, token.id);
              return (
                <TokenRow
                  key={token.id.value}
                  name={token.name}
                  value={text}
                  detail={detail}
                  about={token.description}
                  uses={t("library.refs", { count: usage.node_bindings.length })}
                  active={typoEditId === token.id.value}
                  onOpen={() => loadTypoForEdit(token)}
                  bind={selectedNode?.kind === "text" ? { label: t("library.bindText"), onBind: () => bindSelectedNode("typography", token.id.value) } : null}
                >
                  {swatches}
                </TokenRow>
              );
            })}
          </ul>

          {typoEditor("both")}
        </div>
      )}

      {section === "spacing" && (
        <div
          id={`${idPrefix}-panel-spacing`}
          className="lh-library-section"
          role="region"
          aria-labelledby={sectionNameId}
        >
          <h3>{t("library.metric.title")}</h3>
          {metricTokens.length === 0 ? example("library.metric.about", EXAMPLE_METRICS) : null}
          <ul className="lh-library-list">
            {metricTokens.map((token) => {
              const { text, swatches } = shownValue(token);
              const usage = storedTokenUsage(document, token.id);
              return (
                <TokenRow
                  key={token.id.value}
                  name={token.name}
                  value={text}
                  about={token.description}
                  uses={`${t(`library.kind.${token.kind.kind}`)} · ${t("library.refs", { count: usage.node_bindings.length })}`}
                  active={metricEditId === token.id.value}
                  onOpen={() => loadMetricForEdit(token)}
                  bind={
                    !selectedNode
                      ? null
                      : token.kind.kind === "spacing"
                        ? { label: t("library.bindGap"), onBind: () => bindSelectedNode("gap", token.id.value) }
                        : token.kind.kind === "radius"
                          ? { label: t("library.bindRadius"), onBind: () => bindSelectedNode("radius", token.id.value) }
                          : null
                  }
                >
                  {swatches}
                </TokenRow>
              );
            })}
          </ul>

          {metricEditor("both")}
        </div>
      )}

      {section === "icons" && icons ? (
        <React.Suspense fallback={<p className="lh-inspector-hint" role="status">{t("icons.loading")}</p>}>
          <IconPanel document={document} swapping={icons.swapping} onCancelSwap={icons.onCancelSwap} onChoose={icons.onChoose} onStatus={onStatus} />
        </React.Suspense>
      ) : null}

      {section === "values" && (
        <div id={`${idPrefix}-panel-values`} className="lh-library-section" role="region" aria-labelledby={sectionNameId}>
          <ValueLibrary
            document={document}
            pageId={pageId}
            editId={valueEditId}
            onEditId={setValueEditId}
            run={runTokenCommand}
            report={report}
            onDelete={askDeleteToken}
            onShowLayers={onSelectionChange ?? null}
            editor={editor}
            active={allForm === "values"}
            onNew={() => setAllForm("values")}
            onOpen={() => {
              if (editorHost) openAside();
            }}
            status={statusInForm ? statusLine : null}
          >
            {(loadValue) => (
              <TokenList
                document={document}
                pageId={pageId}
                openId={editedToken}
                onOpen={(token) => openFromAll(token, loadValue)}
                valueOf={(token) => tokenValueText(document, token, artworkTheme, locale, t, allResolver)}
                resolver={allResolver}
                run={runTokenCommand}
                onShowLayers={onSelectionChange ?? null}
              />
            )}
          </ValueLibrary>
          {allForm === "colors" ? colorEditor("form") : allForm === "typography" ? typoEditor("form") : allForm === "spacing" ? metricEditor("form") : null}
        </div>
      )}

      {section === "styles" && (
        <div id={`${idPrefix}-panel-styles`} className="lh-library-section" role="region" aria-labelledby={sectionNameId}>
          <StyleList document={document} pageId={pageId} selectedNode={selectedNode} run={runTokenCommand} onShowLayers={onSelectionChange ?? null} />
          {/* Without an open side panel the line stands at the end of the library. */}
          {editorHost && aside ? statusLine : null}
        </div>
      )}

      {section === "components" && (
        <ComponentLibrarySection
          document={document}
          pageId={pageId}
          selectedNode={selectedNode}
          selection={selection}
          onCommand={onCommand}
          onPreview={onPreview}
          onSelectionChange={onSelectionChange}
          onSelectInstances={onSelectInstances}
          onDeleteComponent={onDeleteComponent}
          onSeeAllComponents={onSeeAllComponents}
          onInsert={onInsert}
          sceneNodes={sceneNodes}
          report={report}
          initialComponentId={componentId}
          asideHost={editorHost}
          asideOpen={aside}
          onAside={(open) => (open ? openAside() : closeAside())}
          onExample={() => {
            inserting.current = true;
          }}
          status={statusLine}
          panelId={`${idPrefix}-panel-components`}
          labelledById={sectionNameId}
          loadRenderer={loadRenderer}
          assetUrls={assetUrls}
        />
      )}

      {section === "system" && (
        <TokenSystemPanel
          document={document}
          panelId={`${idPrefix}-panel-system`}
          labelledById={sectionNameId}
          run={runTokenCommand}
          report={report}
        />
      )}

      {section === "versions" && (
        <LibraryVersionsPanel
          document={document}
          pageId={pageId}
          panelId={`${idPrefix}-panel-versions`}
          labelledById={sectionNameId}
          run={runTokenCommand}
          onSelectionChange={onSelectionChange}
          loadRenderer={loadRenderer}
          assetUrls={assetUrls}
        />
      )}

      {(editorHost && aside) || statusInForm ? null : statusLine}
    </div>
    <ConfirmDialog
      open={tokenToDelete !== null}
      onClose={() => setTokenToDelete(null)}
      tone="danger"
      title={t("library.deleteToken.title", { name: tokenToDelete?.name ?? "" })}
      actions={
        <>
          <Button variant="ghost" data-autofocus onClick={() => setTokenToDelete(null)}>
            {t("complib.removeAxisCancel")}
          </Button>
          <Button variant="danger" onClick={() => tokenToDelete && handleDeleteToken(tokenToDelete.id)}>
            {t("sections.delete")}
          </Button>
        </>
      }
    >
      <p>{t(notes.changed.length > 0 ? "library.deleteToken.bodyChanged" : "library.deleteToken.body", { count: tokenToDelete?.uses ?? 0 })}</p>
      <TokenDeletionNotes {...notes} />
      {usedBy.length > 0 ? (
        <p>{t("library.deleteToken.layers", { layers: shortList(usedBy.map(useWords)) })}</p>
      ) : null}
      {usedHere.length > 0 && onSelectionChange ? (
        <button
          type="button"
          className="lh-inspector-button"
          onClick={() => {
            setTokenToDelete(null);
            onSelectionChange(usedHere);
          }}
        >
          {t("library.values.showLayers")}
        </button>
      ) : null}
    </ConfirmDialog>
    </>
  );
};
