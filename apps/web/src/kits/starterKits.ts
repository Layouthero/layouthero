import { getLocaleSnapshot, localizedFields, translateNow, type MessageKey } from "../i18n/index.ts";
import {
  FORMAT_VERSION,
  MAX_COORDINATE,
  PINNED_FONT_ID,
  createId,
  packArchive,
  pictureRefs,
  sanitizeSvg,
  unpackArchive,
  validateStrict,
  type ArchiveEntry,
  type AssetManifest,
  type Component,
  type Document,
  type Node,
  type Token,
  retargetLinks,
} from "@layouthero/core";
import { EXAMPLE_PICTURES, exampleDocument, type ExampleId } from "./examples.ts";

export type StarterKitId = ExampleId | "kit-saas" | "kit-commerce" | "kit-mobile" | "kit-go08-forma";

export interface StarterKitAsset {
  sha256: string;
  mimeType: "image/svg+xml";
  width: number;
  height: number;
  license: string;
  source: string;
  svg: string;
}

export interface StarterKitMetadata {
  id: StarterKitId;
  name: string;
  category: "SaaS" | "Commerce" | "Mobile" | "Tutorial" | "Example";
  platform: string;
  description: string;
  attribution: string;
  license: string;
  version: string;
  breakpoints: readonly [320, 390, 768, 1440];
  screenSummary: string[];
}

export interface StarterKit extends StarterKitMetadata {
  document: Document;
  assets: readonly StarterKitAsset[];
}

export interface MissingAssetRecoveryDiagnostic {
  code: "MISSING_ASSET" | "INCOMPATIBLE_VERSION" | "INVALID_DOCUMENT";
  nodeId?: string;
  assetSha256?: string;
  message: string;
  recoverable: boolean;
}

export interface KitInspectionResult {
  ok: boolean;
  diagnostics: MissingAssetRecoveryDiagnostic[];
  recoveredDocument?: Document;
  dependencies: {
    tokenCount: number;
    componentCount: number;
    instanceCount: number;
    assetCount: number;
    nodeCount: number;
  };
}

const SVG_SAAS = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="32" viewBox="0 0 96 32"><rect width="32" height="32" rx="8" fill="#5849D5"/><path d="M9 22L15 11L21 18L25 13" stroke="#FFFFFF" stroke-width="2.5" fill="none" stroke-linecap="round"/></svg>`;
const SVG_COMMERCE = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#ECFDF5"/><circle cx="32" cy="28" r="14" fill="#10B981"/><rect x="18" y="46" width="28" height="6" rx="3" fill="#047857"/></svg>`;
const SVG_MOBILE = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#EEF2FF"/><rect x="20" y="10" width="24" height="44" rx="6" fill="#4F46E5"/><circle cx="32" cy="46" r="2.5" fill="#FFFFFF"/></svg>`;

const ASSET_SAAS: StarterKitAsset = {
  sha256: "1ec0647eef89c8d27c72390f32c2966fd504c06ede55de04af68247f42ea05be",
  mimeType: "image/svg+xml",
  width: 96,
  height: 32,
  license: "CC0-1.0",
  source: "LayoutHero Core Design (original SVG)",
  svg: SVG_SAAS,
};

const ASSET_COMMERCE: StarterKitAsset = {
  sha256: "917aafeae5b57bf16994732f68a4ff3afe77b1261412b27c6ae6b76c0e4d5ed0",
  mimeType: "image/svg+xml",
  width: 64,
  height: 64,
  license: "CC0-1.0",
  source: "LayoutHero Commerce Guild (original SVG)",
  svg: SVG_COMMERCE,
};

const ASSET_MOBILE: StarterKitAsset = {
  sha256: "c3e56b57c195e50341b7843b0d62f1bb1090de9ac5280ef2fa8289dae74a118d",
  mimeType: "image/svg+xml",
  width: 64,
  height: 64,
  license: "CC0-1.0",
  source: "LayoutHero Mobile Team (original SVG)",
  svg: SVG_MOBILE,
};

function makeNode(
  partial: Partial<Node> & Pick<Node, "id" | "kind" | "name">,
): Node {
  return {
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [MAX_COORDINATE, MAX_COORDINATE],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...partial,
  };
}

function makeText(
  id: string,
  name: string,
  parentId: string,
  characters: string,
  fontSize: number,
  width: number,
  height: number,
  color: { r: number; g: number; b: number; a: number },
  tokenFill?: string,
): Node {
  return makeNode({
    id: { value: id },
    kind: "text",
    name,
    parent_id: { value: parentId },
    geometry: { x: 0, y: 0, width, height, rotation: 0 },
    size_mode: ["fill", "fixed"],
    paint: { kind: "solid", ...color },
    token_bindings: tokenFill ? { fill: { value: tokenFill } } : undefined,
    text: {
      font_id: PINNED_FONT_ID,
      characters,
      font_size: fontSize,
      line_height: Math.round(fontSize * 1.4),
      align: "left",
    },
  });
}

function sharedPaletteTokens(accentLight: [number, number, number], accentDark: [number, number, number]): Token[] {
  return [
    {
      id: { value: "tok-surface-canvas" },
      name: "surface/canvas",
      kind: { kind: "color" },
      alias: null,
      value: { r: 248, g: 249, b: 252, a: 255 },
      modes: {
        light: { r: 248, g: 249, b: 252, a: 255 },
        dark: { r: 24, g: 27, b: 37, a: 255 },
      },
    },
    {
      id: { value: "tok-surface-card" },
      name: "surface/card",
      kind: { kind: "color" },
      alias: null,
      value: { r: 255, g: 255, b: 255, a: 255 },
      modes: {
        light: { r: 255, g: 255, b: 255, a: 255 },
        dark: { r: 32, g: 36, b: 49, a: 255 },
      },
    },
    {
      id: { value: "tok-accent-primary" },
      name: "accent/primary",
      kind: { kind: "color" },
      alias: null,
      value: { r: accentLight[0], g: accentLight[1], b: accentLight[2], a: 255 },
      modes: {
        light: { r: accentLight[0], g: accentLight[1], b: accentLight[2], a: 255 },
        dark: { r: accentDark[0], g: accentDark[1], b: accentDark[2], a: 255 },
      },
    },
    {
      id: { value: "tok-space-md" },
      name: "spacing/md",
      kind: { kind: "spacing" },
      alias: null,
      value: 16,
    },
    {
      id: { value: "tok-radius-card" },
      name: "radius/card",
      kind: { kind: "radius" },
      alias: null,
      value: 12,
    },
    {
      id: { value: "tok-type-heading" },
      name: "typography/heading",
      kind: { kind: "typography" },
      alias: null,
      value: {
        font_family: "Inter",
        font_size: 20,
        font_weight: 600,
        line_height: 28,
        letter_spacing: 0,
      },
    },
  ];
}

function makeButtonComponent(compId: string, name: string, accentToken: string): Component {
  return {
    id: { value: compId },
    name,
    root_node_id: { value: `${compId}-root` },
    nodes: [
      makeNode({
        id: { value: `${compId}-root` },
        kind: "frame",
        name: "Button Frame",
        children: [{ value: `${compId}-label` }],
        geometry: { x: 0, y: 0, width: 128, height: 40, rotation: 0 },
        layout: {
          kind: "row",
          gap: 8,
          padding: { top: 8, right: 16, bottom: 8, left: 16 },
          align: "center",
        },
        size_mode: ["fixed", "fixed"],
        paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
        token_bindings: { fill: { value: accentToken } },
      }),
      makeNode({
        id: { value: `${compId}-label` },
        kind: "text",
        name: "Label",
        parent_id: { value: `${compId}-root` },
        geometry: { x: 0, y: 0, width: 96, height: 22, rotation: 0 },
        size_mode: ["fill", "fixed"],
        paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
        text: {
          font_id: PINNED_FONT_ID,
          characters: "Continue",
          font_size: 14,
          line_height: 20,
          align: "center",
        },
      }),
    ],
    overrides_whitelist: ["text", "paint"],
    variant_axes: [
      { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
    ],
    variants: [
      { combination: { tone: "primary" }, properties: {} },
      {
        combination: { tone: "secondary" },
        properties: { paint: { kind: "solid", r: 71, g: 85, b: 105, a: 255 } },
      },
    ],
  };
}

function buildSaasKitDocument(): Document {
  return {
    manifest: {
      active_branch: null,
      format_version: FORMAT_VERSION,
      document_id: { value: "kit-saas-doc" },
      project_id: { value: "kit-saas-proj" },
      title: "SaaS Analytics Studio",
      created_at: "2026-12-17T22:00:00.000Z",
      updated_at: "2026-12-17T22:00:00.000Z",
      artwork_theme: "light",
      pages: [
        {
          id: { value: "saas-page-1" },
          name: "Overview Dashboard",
          ordered_root_ids: [{ value: "saas-root" }],
          nodes: [
            makeNode({
              id: { value: "saas-root" },
              kind: "frame",
              name: "Dashboard Shell",
              children: [
                { value: "saas-topbar" },
                { value: "saas-kpi-row" },
                { value: "saas-cta-panel" },
              ],
              geometry: { x: 0, y: 0, width: 1200, height: 640, rotation: 0 },
              layout: {
                kind: "column",
                gap: 16,
                padding: { top: 16, right: 16, bottom: 16, left: 16 },
                align: "start",
              },
              size_mode: ["fill", "hug"],
              paint: { kind: "solid", r: 248, g: 249, b: 252, a: 255 },
              token_bindings: { fill: { value: "tok-surface-canvas" }, gap: { value: "tok-space-md" } },
            }),
            makeNode({
              id: { value: "saas-topbar" },
              kind: "frame",
              name: "Top Navigation",
              parent_id: { value: "saas-root" },
              children: [{ value: "saas-brand-mark" }, { value: "saas-nav-title" }],
              geometry: { x: 0, y: 0, width: 320, height: 56, rotation: 0 },
              layout: {
                kind: "row",
                gap: 12,
                padding: { top: 12, right: 16, bottom: 12, left: 16 },
                align: "center",
              },
              size_mode: ["fill", "fixed"],
              paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
              token_bindings: { fill: { value: "tok-surface-card" } },
            }),
            makeNode({
              id: { value: "saas-brand-mark" },
              kind: "image",
              name: "Brand Logo",
              parent_id: { value: "saas-topbar" },
              geometry: { x: 0, y: 0, width: 96, height: 32, rotation: 0 },
              size_mode: ["fixed", "fixed"],
              asset_ref: ASSET_SAAS.sha256,
              paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
            }),
            makeText(
              "saas-nav-title",
              "Workspace Title",
              "saas-topbar",
              "Revenue & Activation",
              18,
              160,
              28,
              { r: 24, g: 27, b: 37, a: 255 },
            ),
            makeNode({
              id: { value: "saas-kpi-row" },
              kind: "frame",
              name: "KPI Row",
              parent_id: { value: "saas-root" },
              children: [{ value: "saas-kpi-1" }, { value: "saas-kpi-2" }],
              geometry: { x: 0, y: 0, width: 320, height: 112, rotation: 0 },
              layout: {
                kind: "row",
                gap: 12,
                padding: { top: 0, right: 0, bottom: 0, left: 0 },
                align: "start",
              },
              size_mode: ["fill", "hug"],
            }),
            makeNode({
              id: { value: "saas-kpi-1" },
              kind: "frame",
              name: "MRR Card",
              parent_id: { value: "saas-kpi-row" },
              children: [{ value: "saas-kpi-1-txt" }],
              geometry: { x: 0, y: 0, width: 132, height: 96, rotation: 0 },
              layout: {
                kind: "column",
                gap: 4,
                padding: { top: 12, right: 12, bottom: 12, left: 12 },
                align: "start",
              },
              size_mode: ["fill", "fixed"],
              paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
              token_bindings: { fill: { value: "tok-surface-card" } },
            }),
            makeText(
              "saas-kpi-1-txt",
              "MRR Value",
              "saas-kpi-1",
              "$48.2k MRR",
              16,
              108,
              24,
              { r: 15, g: 23, b: 42, a: 255 },
            ),
            makeNode({
              id: { value: "saas-kpi-2" },
              kind: "frame",
              name: "Conversion Card",
              parent_id: { value: "saas-kpi-row" },
              children: [{ value: "saas-kpi-2-txt" }],
              geometry: { x: 0, y: 0, width: 132, height: 96, rotation: 0 },
              layout: {
                kind: "column",
                gap: 4,
                padding: { top: 12, right: 12, bottom: 12, left: 12 },
                align: "start",
              },
              size_mode: ["fill", "fixed"],
              paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
              token_bindings: { fill: { value: "tok-surface-card" } },
            }),
            makeText(
              "saas-kpi-2-txt",
              "Trial Conversion",
              "saas-kpi-2",
              "14.8% conv",
              16,
              108,
              24,
              { r: 15, g: 23, b: 42, a: 255 },
            ),
            makeNode({
              id: { value: "saas-cta-panel" },
              kind: "frame",
              name: "Action Bar",
              parent_id: { value: "saas-root" },
              children: [{ value: "saas-primary-cta" }],
              geometry: { x: 0, y: 0, width: 280, height: 64, rotation: 0 },
              layout: {
                kind: "row",
                gap: 12,
                padding: { top: 12, right: 12, bottom: 12, left: 12 },
                align: "end",
              },
              size_mode: ["fill", "hug"],
              paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
              token_bindings: { fill: { value: "tok-surface-card" } },
            }),
            makeNode({
              id: { value: "saas-primary-cta" },
              kind: "instance",
              name: "Export Report CTA",
              parent_id: { value: "saas-cta-panel" },
              component_ref: { value: "comp-saas-btn" },
              variant: { tone: "primary" },
              geometry: { x: 0, y: 0, width: 128, height: 40, rotation: 0 },
              size_mode: ["fixed", "fixed"],
              overrides: {
                text: {
                  font_id: PINNED_FONT_ID,
                  characters: "Export Report",
                  font_size: 14,
                  line_height: 20,
                  align: "center",
                },
              },
            }),
          ],
        },
      ],
      revision: 1,
    },
    tokens: sharedPaletteTokens([88, 73, 213], [178, 169, 255]),
    components: [makeButtonComponent("comp-saas-btn", "SaaSButton", "tok-accent-primary")],
  };
}

function buildCommerceKitDocument(): Document {
  return {
    manifest: {
      active_branch: null,
      format_version: FORMAT_VERSION,
      document_id: { value: "kit-commerce-doc" },
      project_id: { value: "kit-commerce-proj" },
      title: "Storefront Showcase",
      created_at: "2026-12-17T22:00:00.000Z",
      updated_at: "2026-12-17T22:00:00.000Z",
      artwork_theme: "light",
      pages: [
        {
          id: { value: "commerce-page-1" },
          name: "Product Catalog",
          ordered_root_ids: [{ value: "commerce-root" }],
          nodes: [
            makeNode({
              id: { value: "commerce-root" },
              kind: "frame",
              name: "Storefront Shell",
              children: [{ value: "commerce-hero" }, { value: "commerce-grid" }],
              geometry: { x: 0, y: 0, width: 1200, height: 680, rotation: 0 },
              layout: {
                kind: "column",
                gap: 16,
                padding: { top: 16, right: 16, bottom: 16, left: 16 },
                align: "start",
              },
              size_mode: ["fill", "hug"],
              paint: { kind: "solid", r: 248, g: 249, b: 252, a: 255 },
              token_bindings: { fill: { value: "tok-surface-canvas" } },
            }),
            makeNode({
              id: { value: "commerce-hero" },
              kind: "frame",
              name: "Featured Drop",
              parent_id: { value: "commerce-root" },
              children: [{ value: "commerce-badge" }, { value: "commerce-headline" }],
              geometry: { x: 0, y: 0, width: 280, height: 96, rotation: 0 },
              layout: {
                kind: "row",
                gap: 12,
                padding: { top: 16, right: 16, bottom: 16, left: 16 },
                align: "center",
              },
              size_mode: ["fill", "hug"],
              paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
              token_bindings: { fill: { value: "tok-surface-card" } },
            }),
            makeNode({
              id: { value: "commerce-badge" },
              kind: "image",
              name: "Product Emblem",
              parent_id: { value: "commerce-hero" },
              geometry: { x: 0, y: 0, width: 64, height: 64, rotation: 0 },
              size_mode: ["fixed", "fixed"],
              asset_ref: ASSET_COMMERCE.sha256,
              paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 },
            }),
            makeText(
              "commerce-headline",
              "Collection Title",
              "commerce-hero",
              "Autumn Studio Drop",
              18,
              180,
              28,
              { r: 15, g: 23, b: 42, a: 255 },
            ),
            makeNode({
              id: { value: "commerce-grid" },
              kind: "frame",
              name: "Product Cards",
              parent_id: { value: "commerce-root" },
              children: [{ value: "commerce-card-a" }, { value: "commerce-cta" }],
              geometry: { x: 0, y: 0, width: 280, height: 140, rotation: 0 },
              layout: {
                kind: "column",
                gap: 12,
                padding: { top: 12, right: 12, bottom: 12, left: 12 },
                align: "start",
              },
              size_mode: ["fill", "hug"],
              paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
              token_bindings: { fill: { value: "tok-surface-card" } },
            }),
            makeText(
              "commerce-card-a",
              "Product Title",
              "commerce-grid",
              "Minimal Desk Lamp — $129",
              16,
              220,
              26,
              { r: 15, g: 23, b: 42, a: 255 },
            ),
            makeNode({
              id: { value: "commerce-cta" },
              kind: "instance",
              name: "Add to Bag",
              parent_id: { value: "commerce-grid" },
              component_ref: { value: "comp-commerce-btn" },
              variant: { tone: "primary" },
              geometry: { x: 0, y: 0, width: 128, height: 40, rotation: 0 },
              size_mode: ["fixed", "fixed"],
              overrides: {
                text: {
                  font_id: PINNED_FONT_ID,
                  characters: "Add to Bag",
                  font_size: 14,
                  line_height: 20,
                  align: "center",
                },
              },
            }),
          ],
        },
      ],
      revision: 1,
    },
    tokens: sharedPaletteTokens([16, 185, 129], [52, 211, 153]),
    components: [makeButtonComponent("comp-commerce-btn", "StoreButton", "tok-accent-primary")],
  };
}

function buildMobileKitDocument(): Document {
  return {
    manifest: {
      active_branch: null,
      format_version: FORMAT_VERSION,
      document_id: { value: "kit-mobile-doc" },
      project_id: { value: "kit-mobile-proj" },
      title: "Mobile Companion Flow",
      created_at: "2026-12-17T22:00:00.000Z",
      updated_at: "2026-12-17T22:00:00.000Z",
      artwork_theme: "light",
      pages: [
        {
          id: { value: "mobile-page-1" },
          name: "Onboarding Screen",
          ordered_root_ids: [{ value: "mobile-root" }],
          nodes: [
            makeNode({
              id: { value: "mobile-root" },
              kind: "frame",
              name: "Mobile Screen",
              children: [
                { value: "mobile-hero-card" },
                { value: "mobile-feature-list" },
                { value: "mobile-footer-cta" },
              ],
              geometry: { x: 0, y: 0, width: 390, height: 700, rotation: 0 },
              layout: {
                kind: "column",
                gap: 16,
                padding: { top: 20, right: 16, bottom: 20, left: 16 },
                align: "start",
              },
              size_mode: ["fill", "hug"],
              paint: { kind: "solid", r: 248, g: 249, b: 252, a: 255 },
              token_bindings: { fill: { value: "tok-surface-canvas" } },
            }),
            makeNode({
              id: { value: "mobile-hero-card" },
              kind: "frame",
              name: "Welcome Card",
              parent_id: { value: "mobile-root" },
              children: [{ value: "mobile-illustration" }, { value: "mobile-welcome-title" }],
              geometry: { x: 0, y: 0, width: 280, height: 112, rotation: 0 },
              layout: {
                kind: "row",
                gap: 12,
                padding: { top: 16, right: 16, bottom: 16, left: 16 },
                align: "center",
              },
              size_mode: ["fill", "hug"],
              paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
              token_bindings: { fill: { value: "tok-surface-card" } },
            }),
            makeNode({
              id: { value: "mobile-illustration" },
              kind: "image",
              name: "Device Illustration",
              parent_id: { value: "mobile-hero-card" },
              geometry: { x: 0, y: 0, width: 64, height: 64, rotation: 0 },
              size_mode: ["fixed", "fixed"],
              asset_ref: ASSET_MOBILE.sha256,
              paint: { kind: "solid", r: 79, g: 70, b: 229, a: 255 },
            }),
            makeText(
              "mobile-welcome-title",
              "Welcome Title",
              "mobile-hero-card",
              "Sync On The Go",
              18,
              160,
              28,
              { r: 15, g: 23, b: 42, a: 255 },
            ),
            makeNode({
              id: { value: "mobile-feature-list" },
              kind: "frame",
              name: "Feature Highlights",
              parent_id: { value: "mobile-root" },
              children: [{ value: "mobile-feature-1" }],
              geometry: { x: 0, y: 0, width: 280, height: 64, rotation: 0 },
              layout: {
                kind: "column",
                gap: 8,
                padding: { top: 12, right: 12, bottom: 12, left: 12 },
                align: "start",
              },
              size_mode: ["fill", "hug"],
              paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
              token_bindings: { fill: { value: "tok-surface-card" } },
            }),
            makeText(
              "mobile-feature-1",
              "Feature Item",
              "mobile-feature-list",
              "Offline checkpoints & review",
              14,
              220,
              24,
              { r: 51, g: 65, b: 85, a: 255 },
            ),
            makeNode({
              id: { value: "mobile-footer-cta" },
              kind: "instance",
              name: "Get Started CTA",
              parent_id: { value: "mobile-root" },
              component_ref: { value: "comp-mobile-btn" },
              variant: { tone: "primary" },
              geometry: { x: 0, y: 0, width: 128, height: 40, rotation: 0 },
              size_mode: ["fixed", "fixed"],
              overrides: {
                text: {
                  font_id: PINNED_FONT_ID,
                  characters: "Get Started",
                  font_size: 14,
                  line_height: 20,
                  align: "center",
                },
              },
            }),
          ],
        },
      ],
      revision: 1,
    },
    tokens: sharedPaletteTokens([79, 70, 229], [165, 180, 252]),
    components: [makeButtonComponent("comp-mobile-btn", "MobileButton", "tok-accent-primary")],
  };
}

/**
 * The first exercise: one screen with a heading and a description in a column, so a longer heading
 * moves the description down. The version with the description fixed over the heading, which the
 * audit has to find, is the test fixture `__fixtures__/formaOverlap.ts`.
 */
function buildGo08FormaKitDocument(): Document {
  const headerText = "Przedmioty, które zmieniają przestrzeń";
  const bodyText =
    "Codzienne przedmioty zmieniają przestrzeń, gdy forma odpowiada na sposób ich użycia.";
  return {
    manifest: {
      active_branch: null,
      format_version: FORMAT_VERSION,
      document_id: { value: "kit-go08-forma-doc" },
      project_id: { value: "kit-go08-forma-proj" },
      title: "Forma — pierwsze 15 minut",
      created_at: "2026-12-19T20:00:00.000Z",
      updated_at: "2026-12-19T20:00:00.000Z",
      artwork_theme: "light",
      pages: [
        {
          id: { value: "go08-forma-page" },
          name: "Forma",
          ordered_root_ids: [{ value: "go08-forma-root" }],
          nodes: [
            makeNode({
              id: { value: "go08-forma-root" },
              kind: "frame",
              name: "Forma",
              children: [{ value: "go08-forma-header" }, { value: "go08-forma-desc" }],
              geometry: { x: 0, y: 0, width: 390, height: 794, rotation: 0 },
              layout: { kind: "column", gap: 16, padding: { top: 24, right: 24, bottom: 24, left: 24 }, align: "start" },
              size_mode: ["fixed", "fixed"],
              paint: { kind: "solid", r: 245, g: 243, b: 238, a: 255 },
            }),
            makeNode({
              id: { value: "go08-forma-header" },
              kind: "text",
              name: "Nagłówek",
              parent_id: { value: "go08-forma-root" },
              geometry: { x: 24, y: 24, width: 342, height: 80, rotation: 0 },
              size_mode: ["fill", "hug"],
              paint: { kind: "solid", r: 24, g: 24, b: 27, a: 255 },
              text: {
                font_id: PINNED_FONT_ID,
                characters: headerText,
                font_size: 32,
                line_height: 40,
                align: "left",
              },
            }),
            makeNode({
              id: { value: "go08-forma-desc" },
              kind: "text",
              name: "Opis",
              parent_id: { value: "go08-forma-root" },
              geometry: { x: 24, y: 120, width: 342, height: 44, rotation: 0 },
              size_mode: ["fill", "hug"],
              paint: { kind: "solid", r: 78, g: 78, b: 86, a: 255 },
              text: {
                font_id: PINNED_FONT_ID,
                characters: bodyText,
                font_size: 16,
                line_height: 22,
                align: "left",
              },
            }),
          ],
        },
      ],
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const KITS: readonly StarterKit[] = [
  {
    id: "kit-saas",
    name: "SaaS Analytics Studio",
    category: "SaaS",
    platform: "Web SaaS",
    description: "Panel metryk, nawigacja z logo SVG, karty KPI w układzie auto-layout oraz komponent CTA.",
    attribution: "LayoutHero Core Design",
    license: "CC0-1.0",
    version: "1.0.0",
    breakpoints: [320, 390, 768, 1440],
    screenSummary: ["Overview Dashboard"],
    document: buildSaasKitDocument(),
    assets: [ASSET_SAAS],
  },
  {
    id: "kit-commerce",
    name: "Storefront Showcase",
    category: "Commerce",
    platform: "Web Commerce",
    description: "Karta kolekcji sklepowej, odznaka SVG produktu, tokeny kolorystyczne oraz przycisk koszyka.",
    attribution: "LayoutHero Commerce Guild",
    license: "CC0-1.0",
    version: "1.0.0",
    breakpoints: [320, 390, 768, 1440],
    screenSummary: ["Product Catalog"],
    document: buildCommerceKitDocument(),
    assets: [ASSET_COMMERCE],
  },
  {
    id: "kit-mobile",
    name: "Mobile Companion Flow",
    category: "Mobile",
    platform: "iOS & Android Mobile",
    description: "Ekran powitalny aplikacji mobilnej z ilustracją SVG, listą funkcji i komponentem akcji.",
    attribution: "LayoutHero Mobile Team",
    license: "CC0-1.0",
    version: "1.0.0",
    breakpoints: [320, 390, 768, 1440],
    screenSummary: ["Onboarding Screen"],
    document: buildMobileKitDocument(),
    assets: [ASSET_MOBILE],
  },
  {
    id: "kit-go08-forma",
    name: "Forma",
    category: "Tutorial",
    platform: "Web responsywny",
    description:
      "Jeden ekran telefonu z nagłówkiem i opisem. Dobry na pierwsze ćwiczenie.",
    attribution: "LayoutHero (oryginalna treść)",
    license: "CC0-1.0",
    version: "1.0.0",
    breakpoints: [320, 390, 768, 1440],
    screenSummary: ["Forma 390×794"],
    document: buildGo08FormaKitDocument(),
    assets: [],
  },
];

const KIT_TEXT: Record<string, Partial<Record<"name" | "platform" | "description" | "attribution", MessageKey>>> = {
  "kit-saas": { description: "starter.kit.saas.description" },
  "kit-commerce": { description: "starter.kit.commerce.description" },
  "kit-mobile": { description: "starter.kit.mobile.description" },
  "kit-go08-forma": { name: "starter.kit.forma.name", platform: "starter.kit.forma.platform", description: "starter.kit.forma.description", attribution: "starter.kit.forma.attribution" },
};

export const STARTER_KITS: readonly StarterKit[] = KITS.map((kit) => localizedFields(kit, KIT_TEXT[kit.id] ?? {}));

const example = (id: ExampleId, name: MessageKey, platform: MessageKey, description: MessageKey): StarterKit => {
  const kit = localizedFields(
    {
      id,
      category: "Example" as const,
      attribution: "LayoutHero",
      license: "CC0-1.0",
      version: "1.0.0",
      breakpoints: [320, 390, 768, 1440] as const,
      assets: EXAMPLE_PICTURES[id],
    },
    { name, platform, description },
  );
  // Like the texts of the card, the document follows the language of the app.
  Object.defineProperty(kit, "document", { enumerable: true, get: () => exampleDocument(id, getLocaleSnapshot()) });
  Object.defineProperty(kit, "screenSummary", {
    enumerable: true,
    get: () => exampleDocument(id, getLocaleSnapshot()).manifest.pages[0]!.nodes.filter((node) => !node.parent_id).map((node) => node.name),
  });
  return kit as unknown as StarterKit;
};

/**
 * What the New project screen offers. The older small layouts of `STARTER_KITS` are not offered any
 * more: they are kept for the frozen layout baselines and for tests that need a small document.
 */
export const EXAMPLE_KITS: readonly StarterKit[] = [
  example("example-landing", "starter.example.landing.name", "starter.example.landing.platform", "starter.example.landing.description"),
  example("example-dashboard", "starter.example.dashboard.name", "starter.example.dashboard.platform", "starter.example.dashboard.description"),
  example("example-mobile", "starter.example.mobile.name", "starter.example.mobile.platform", "starter.example.mobile.description"),
  example("example-first", "starter.kit.forma.name", "starter.kit.forma.platform", "starter.example.first.description"),
];

export const ALL_KITS: readonly StarterKit[] = [...EXAMPLE_KITS, ...STARTER_KITS];

export function getStarterKit(id: StarterKitId): StarterKit | undefined {
  return ALL_KITS.find((kit) => kit.id === id);
}

export interface StarterAssetDraft {
  bytes: Uint8Array;
  sha256: string;
  mimeType: "image/svg+xml";
  width: number;
  height: number;
  license: string;
  source: string;
}

/** Bytes that must be stored with the project so `asset_ref` still resolves after reload. */
export function starterKitAssetDrafts(kitId: StarterKitId): StarterAssetDraft[] {
  const kit = getStarterKit(kitId);
  if (!kit) {
    throw new Error(`Unknown starter kit "${kitId}".`);
  }
  return kit.assets.map((asset) => ({
    bytes: new TextEncoder().encode(asset.svg),
    sha256: asset.sha256,
    mimeType: asset.mimeType,
    width: asset.width,
    height: asset.height,
    license: asset.license,
    source: asset.source,
  }));
}

/**
 * Duplicate a starter kit into a brand-new Document with fresh IDs for document,
 * project, pages, and nodes while keeping the source starter kit immutable.
 */
export function instantiateStarterKit(kitId: StarterKitId, titleOverride?: string): Document {
  const kit = getStarterKit(kitId);
  if (!kit) {
    throw new Error(`Unknown starter kit "${kitId}".`);
  }

  const copy = structuredClone(kit.document);
  // Only the entries of the pictures the kit carries travel with it.
  if (copy.animated_pictures) {
    const pictures = pictureRefs(copy);
    const carried = copy.animated_pictures.filter((hash) => pictures.has(hash));
    if (carried.length > 0) copy.animated_pictures = carried;
    else delete copy.animated_pictures;
  }
  const nowIso = new Date().toISOString();
  copy.manifest.document_id = createId();
  copy.manifest.project_id = createId();
  copy.manifest.title = titleOverride?.trim() || kit.name;
  copy.manifest.created_at = nowIso;
  copy.manifest.updated_at = nowIso;
  copy.manifest.revision = 1;

  // Fresh ids for every page and layer first, so links between pages point at the new ids.
  const pageIdMap = new Map<string, string>();
  const nodeIdMap = new Map<string, string>();
  for (const page of copy.manifest.pages) pageIdMap.set(page.id.value, createId().value);
  for (const page of copy.manifest.pages) {
    for (const node of page.nodes) nodeIdMap.set(node.id.value, createId().value);
  }
  const remapTarget = (target: string): string => {
    if (target.startsWith("node:")) {
      const copyId = nodeIdMap.get(target.slice(5));
      return copyId !== undefined ? `node:${copyId}` : target;
    }
    if (target.startsWith("page:")) {
      const copyId = pageIdMap.get(target.slice(5));
      return copyId !== undefined ? `page:${copyId}` : target;
    }
    return target;
  };
  for (const page of copy.manifest.pages) {
    page.id = { value: pageIdMap.get(page.id.value)! };
    const idMap = nodeIdMap;
    page.ordered_root_ids = page.ordered_root_ids.map((rid) => ({
      value: idMap.get(rid.value) ?? rid.value,
    }));
    for (const node of page.nodes) {
      node.id = { value: idMap.get(node.id.value) ?? node.id.value };
      if (node.parent_id) {
        node.parent_id = { value: idMap.get(node.parent_id.value) ?? node.parent_id.value };
      }
      node.children = node.children.map((cid) => ({
        value: idMap.get(cid.value) ?? cid.value,
      }));
      retargetLinks(node, remapTarget);
    }
    if (page.prototype) {
      // Links between screens point at layers, so they take the new ids too.
      const renamed = (id: { value: string }) => ({ value: idMap.get(id.value) ?? id.value });
      const { start_frame_id: start, links } = page.prototype;
      page.prototype = {
        ...(start ? { start_frame_id: renamed(start) } : {}),
        links: links.map((link) => ({ ...link, id: createId(), source_node_id: renamed(link.source_node_id), target_frame_id: renamed(link.target_frame_id) })),
      };
    }
  }

  return copy;
}

/**
 * Validate a starter kit (or imported template document) against schema version,
 * strict validation, and asset availability, returning recovery diagnostics and
 * a safely recovered fallback document when an asset is missing.
 */
export function inspectKitAssetsAndRecovery(
  document: Document,
  availableAssetHashes: ReadonlySet<string>,
): KitInspectionResult {
  const diagnostics: MissingAssetRecoveryDiagnostic[] = [];
  const allNodes = document.manifest.pages.flatMap((page) => page.nodes);
  const instanceCount = allNodes.filter((n) => n.kind === "instance").length;

  const dependencies = {
    tokenCount: document.tokens?.length ?? 0,
    componentCount: document.components?.length ?? 0,
    instanceCount,
    assetCount: new Set(allNodes.map((n) => n.asset_ref).filter((a): a is string => Boolean(a))).size,
    nodeCount: allNodes.length,
  };

  if (document.manifest.format_version !== FORMAT_VERSION) {
    diagnostics.push({
      code: "INCOMPATIBLE_VERSION",
      message: translateNow("kits.diag.incompatible", { found: document.manifest.format_version, wanted: FORMAT_VERSION }),
      recoverable: false,
    });
    return { ok: false, diagnostics, dependencies };
  }

  const strict = validateStrict(document);
  if (!strict.ok) {
    diagnostics.push({
      code: "INVALID_DOCUMENT",
      message: strict.error.message,
      recoverable: false,
    });
    return { ok: false, diagnostics, dependencies };
  }

  const recovered = structuredClone(strict.value);
  for (const page of recovered.manifest.pages) {
    for (const node of page.nodes) {
      if (node.asset_ref && !availableAssetHashes.has(node.asset_ref)) {
        diagnostics.push({
          code: "MISSING_ASSET",
          nodeId: node.id.value,
          assetSha256: node.asset_ref,
          message: translateNow("kits.diag.missingAsset", { hash: node.asset_ref.slice(0, 12), name: node.name }),
          recoverable: true,
        });
        node.asset_ref = null;
        if (node.kind === "image") {
          node.kind = "rect";
        }
        if (node.paint.kind === "none") {
          node.paint = { kind: "solid", r: 226, g: 232, b: 240, a: 255 };
        }
      }
    }
  }

  return {
    ok: diagnostics.length === 0,
    diagnostics,
    recoveredDocument: recovered,
    dependencies,
  };
}

/** Build `.lhproj` archive entries for a starter kit (with sanitized SVG bytes) and verify via pack/unpack. */
export async function buildStarterKitArchiveEntries(kitId: StarterKitId): Promise<{
  entries: ArchiveEntry[];
  manifest: AssetManifest;
  roundtripOk: boolean;
  errors: string[];
}> {
  const kit = getStarterKit(kitId);
  if (!kit) {
    return {
      entries: [],
      manifest: { assets: {} },
      roundtripOk: false,
      errors: [`Unknown starter kit "${kitId}".`],
    };
  }

  const encoder = new TextEncoder();
  const assetsMap: Record<string, Uint8Array> = {};
  const manifest: AssetManifest = { assets: {} };

  for (const asset of kit.assets) {
    const sanitized = sanitizeSvg(asset.svg);
    const bytes = encoder.encode(sanitized.svg);
    assetsMap[asset.sha256] = bytes;
    manifest.assets[asset.sha256] = {
      sha256: asset.sha256,
      mime_type: asset.mimeType,
      byte_size: bytes.byteLength,
      dimensions: { width: asset.width, height: asset.height },
      license: asset.license,
      source: asset.source,
    };
  }

  const packed = await packArchive({
    document: kit.document,
    assets: assetsMap,
    manifest,
  });
  if (!packed.ok || !packed.archive || !packed.entries) {
    return { entries: [], manifest, roundtripOk: false, errors: packed.errors };
  }

  const entries: ArchiveEntry[] = packed.entries;
  const unpacked = await unpackArchive(entries);
  return {
    entries,
    manifest: packed.archive.manifest,
    roundtripOk: unpacked.ok,
    errors: unpacked.errors,
  };
}
