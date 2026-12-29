import * as React from "react";
import {
  buildApplyStyleOperations,
  copyNodeStyle,
  createId,
  MAX_ASSET_BYTES,
  importSystemClipboard,
  parseClipboardPayload,
  pictureRefs,
  parseClipboardStyle,
  planClipboardPaste,
  planSystemClipboardPaste,
  serializeClipboard,
  serializeClipboardPayload,
  serializeClipboardStyle,
  sha256Hex,
  type ApplyResult,
  type AssetEntry,
  type ClipboardPayload,
  type ClipboardStyle,
  type CommandResult,
  type ComponentConflict,
  type ComponentConflictChoice,
  type Document,
  type Operation,
  type Page,
  type PasteParentChoice,
  type PastePlanMode,
  type SystemClipboardRawItem,
  isSvgText,
} from "@layouthero/core";
import type { LoadedAsset, ProjectAssetDraft, StorageResult } from "../storage/index.ts";
import { assetDataUrl } from "../canvas/assetLayers.ts";
import type { CanvasActions } from "../canvas/CanvasViewport.tsx";
import { byId } from "../canvas/byId.ts";
import { leftOutText, splitChangeable, withLeftOut } from "../canvas/changeable.ts";
import { chosenParent, putPasted, type PastePlace } from "../canvas/pastePlace.ts";
import { describeSelectionBlock, selectionBlockIn, topmostIds } from "../canvas/selection.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import { Button } from "../components/Button.tsx";
import { loadSharedAsset, shareClipboardAssets } from "./clipboardAssetShare.ts";
import { formatShortcut } from "./commands.ts";
import type { NoticeLevel } from "./useEditorSession.ts";
import { EditorDialog } from "./EditorDialog.tsx";
import { pasteStyleMessage } from "./pasteStyleMessage.ts";
import { coreMessageText } from "../i18n/coreMessages.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { isTextEntry } from "./inputGuard.ts";
import { getLocaleSnapshot, pluralLayers, translate, useI18n, type MessageKey, type MessageParams } from "../i18n/index.ts";

/** Non-hook translate for async callbacks: always reads the active locale at call time. */
const tr = (key: MessageKey, params?: MessageParams): string => translate(getLocaleSnapshot(), key, params);
import {
  clipboardBusy,
  copySessionStyle,
  copyInLine,
  followStylesOfOtherTabs,
  getSessionStructureClipboard,
  getSessionStyleClipboard,
  inClipboardLine,
  readSystemClipboardItems,
  newerSessionStructure,
  noteSystemCopy,
  runningCopy,
  setSessionStructureClipboard,
  setSessionStyleClipboard,
  openSystemClipboardText,
  type Copied,
  type SessionStructureClipboard,
} from "./clipboardSession.ts";
import { changes, check, refusal } from "../components/importFile.ts";
import { pictureToKeep } from "../components/pictureFile.ts";

export interface ClipboardAssetView {
  id: string;
  sha256: string;
  mime_type: string;
  byte_size: number;
  width?: number;
  height?: number;
  license?: string;
  source?: string;
  url: string;
}

export interface ClipboardAssetPersistence {
  load: () => Promise<StorageResult<{ assets: LoadedAsset[] }>>;
  save: (draft: ProjectAssetDraft) => Promise<StorageResult<LoadedAsset>>;
}

export interface EditorClipboardOptions {
  document: Document | undefined;
  pageId: string | undefined;
  selection: string[];
  setSelection: (ids: string[]) => void;
  onCommand?: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  /** The components view is open: nothing pastes behind it. Its fields still take words. */
  viewOpen?: () => boolean;
  canEdit: boolean;
  notify: (message: string, level?: NoticeLevel) => void;
  assets: readonly ClipboardAssetView[];
  assetBytes: Readonly<Record<string, Uint8Array>>;
  assetPersistence?: ClipboardAssetPersistence;
  rememberAsset: (entry: ClipboardAssetView, bytes: Uint8Array) => void;
  /** The canvas knows where layers are drawn and what is in view; without it pasted layers keep their numbers. */
  canvas?: React.RefObject<Pick<CanvasActions, "pagePlaces" | "pastePlace" | "reveal"> | null>;
}

export interface ClipboardCommandActions {
  copy: () => void;
  cut: () => void;
  paste: () => void;
  pasteInPlace: () => void;
  copyStyle: () => void;
  pasteStyle: () => void;
}

export interface EditorClipboardController {
  actions: ClipboardCommandActions;
  dialog: React.ReactNode;
}

interface ParentPromptState {
  payload: ClipboardPayload;
  choices: PasteParentChoice[];
  mode: PastePlanMode;
  componentChoices?: Record<string, ComponentConflictChoice>;
  assetBytes: Record<string, Uint8Array>;
}

interface ComponentPromptState {
  payload: ClipboardPayload;
  conflicts: ComponentConflict[];
  mode: PastePlanMode;
  parentId: string | null;
  assetBytes: Record<string, Uint8Array>;
  choices: Record<string, ComponentConflictChoice>;
}

function manifestFromAssets(assets: readonly ClipboardAssetView[]): Record<string, AssetEntry> {
  const out: Record<string, AssetEntry> = {};
  for (const asset of assets) {
    out[asset.sha256] = {
      sha256: asset.sha256,
      mime_type: asset.mime_type,
      byte_size: asset.byte_size,
      dimensions: { width: asset.width ?? 0, height: asset.height ?? 0 },
      ...(asset.license !== undefined ? { license: asset.license } : {}),
      ...(asset.source !== undefined ? { source: asset.source } : {}),
    };
  }
  return out;
}

function findPageNode(doc: Document, id: string) {
  for (const page of doc.manifest.pages) {
    const node = page.nodes.find((candidate) => candidate.id.value === id);
    if (node) return node;
  }
  return undefined;
}

function pageOf(doc: Document, pageId: string): Page | undefined {
  return doc.manifest.pages.find((item) => item.id.value === pageId);
}

/** The frame or the page (null) for layers that are pasted while there is no canvas to ask. */
function parentWithoutCanvas(page: Page | undefined, selection: readonly string[], sources: readonly string[], explicit: string | null | undefined): string | null {
  if (explicit !== undefined) return explicit;
  return (page && chosenParent(page, selection, sources)) ?? null;
}

function isEditablePasteTarget(target: EventTarget | null): boolean {
  if (isTextEntry(target)) return true;
  return target instanceof HTMLElement && target.closest('[role="dialog"]') !== null;
}

async function collectPasteEventData(
  data: DataTransfer,
): Promise<{ rawItems: SystemClipboardRawItem[] }> {
  const rawItems: SystemClipboardRawItem[] = [];
  const items = data.items;
  if (items && items.length > 0) {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      if (item.kind === "string") {
        const mime = item.type || "text/plain";
        if (mime === "text/plain" || mime === "text" || mime === "image/svg+xml") {
          const text = data.getData(mime);
          if (text) {
            rawItems.push({
              kind: "text",
              mime: mime === "text" ? "text/plain" : mime,
              text,
            });
          }
        }
      } else if (item.kind === "file") {
        const file = typeof item.getAsFile === "function" ? item.getAsFile() : null;
        if (file) {
          const mime = item.type || file.type || "";
          const bytes = new Uint8Array(await file.arrayBuffer());
          rawItems.push({ kind: "file", mime, bytes, ...(file.name ? { name: file.name } : {}) });
        }
      }
    }
  }
  if (rawItems.length === 0 && data.files && data.files.length > 0) {
    for (let i = 0; i < data.files.length; i += 1) {
      const file = data.files[i]!;
      const bytes = new Uint8Array(await file.arrayBuffer());
      rawItems.push({
        kind: "file",
        mime: file.type || "",
        bytes,
        ...(file.name ? { name: file.name } : {}),
      });
    }
  }
  if (rawItems.length === 0 && typeof data.getData === "function") {
    const text = data.getData("text/plain");
    if (text) rawItems.push({ kind: "text", mime: "text/plain", text });
  }
  return { rawItems };
}

function sessionBytesFor(payload: ClipboardPayload): Record<string, Uint8Array> {
  const session = getSessionStructureClipboard();
  const out: Record<string, Uint8Array> = {};
  if (!session) return out;
  for (const hash of Object.keys(payload.assets)) {
    const bytes = session.asset_bytes[hash];
    if (bytes && session.payload.assets[hash]) out[hash] = bytes;
  }
  return out;
}

type ResolvedBytes = { ok: true; bytes: Uint8Array } | { ok: false; message: string };

/**
 * D28: bytes for an asset hash. Order: bytes handed in (session clipboard), this tab's assets,
 * then the same-origin share written by the tab that copied. Every source is re-hashed and size
 * checked, so a tampered or truncated entry is refused with a Polish message, never stored.
 */
async function resolveAssetBytes(
  hash: string,
  local: Uint8Array | undefined,
): Promise<ResolvedBytes> {
  let bytes = local;
  if (!bytes) {
    const shared = await loadSharedAsset(hash);
    if (!shared.ok) {
      return {
        ok: false,
        message:
          shared.reason === "too-large"
            ? tr("clip.assetTooLarge", { hash: hash.slice(0, 8), limit: String(MAX_ASSET_BYTES / (1024 * 1024)) })
            : tr("clip.missingBytes", { hash: hash.slice(0, 8) }),
      };
    }
    bytes = shared.bytes;
  }
  if (bytes.byteLength > MAX_ASSET_BYTES) {
    return {
      ok: false,
      message: tr("clip.assetTooLarge", { hash: hash.slice(0, 8), limit: String(MAX_ASSET_BYTES / (1024 * 1024)) }),
    };
  }
  if ((await sha256Hex(bytes)) !== hash) {
    return { ok: false, message: tr("clip.hashMismatch", { hash: hash.slice(0, 8) }) };
  }
  return { ok: true, bytes };
}

/** The names a paste writes into the document, in the words of the person. */
const pasteLabels = () => ({ copy: tr("clip.name.copy"), text: tr("clip.name.text"), image: tr("clip.name.image") });

/** The browser kept the clipboard to itself; the paste key goes past that. */
const refusedText = (): string => tr("clip.refused", { keys: formatShortcut("Mod+V") ?? "" });

/** Nothing was read: because the browser refused it, or because there was nothing. */
const sayNothingRead = (to: Pick<EditorClipboardOptions, "notify">, read: { state: string } | null | undefined, nothing: string, refused = refusedText()): void =>
  read?.state === "refused" ? to.notify(refused, "error") : to.notify(nothing);

/** What was pasted in a form the project can keep, and what a person should know about it, in the words of the import. */
interface PastedItem {
  item: SystemClipboardRawItem | null;
  refused?: string;
  notes?: string[];
}

async function readPasted(item: SystemClipboardRawItem): Promise<PastedItem> {
  const locale = getLocaleSnapshot();
  const svg = item.kind === "file" ? item.mime === "image/svg+xml" : isSvgText(item.text);
  if (svg) {
    const data = item.kind === "file" ? item.bytes : new TextEncoder().encode(item.text);
    const error = check("svg", data, "", locale).find((entry) => entry.kind === "error");
    return error ? { item: null, refused: error.message } : { item };
  }
  if (item.kind !== "file") return { item };
  // Another format (WebP, HEIC where the browser knows it) or a turned photo is drawn again; a PNG passes as it is.
  const read = await pictureToKeep(item.bytes);
  if (!read) return { item };
  if (!read.ok) return { item: null, refused: refusal(read, item.bytes, locale).message };
  const notes = changes(read.picture).filter((entry) => entry.kind === "warning").map((entry) => entry.message);
  return { item: { ...item, mime: `image/${read.picture.kind}`, bytes: read.picture.data }, notes };
}

/** The core says in one language why it took nothing; a person reads the sentence of the import. An empty text needs none. */
const REFUSED: Partial<Record<string, MessageKey>> = {
  svg: "import.svgUnsupported",
  bitmap: "import.imageInvalid",
  unsupported: "import.unsupported",
};

/** Puts the layers in their place and into the document as one step. */
function applyPaste(
  current: EditorClipboardOptions,
  planned: Document,
  operations: readonly Operation[],
  rootIds: string[],
  page: Page | undefined,
  place: PastePlace | undefined,
): boolean {
  const result = current.onCommand!({
    expected_revision: current.document?.manifest.revision ?? planned.manifest.revision,
    operations: place && page ? putPasted(operations, page, rootIds, place) : [...operations],
  });
  if (!result.ok) {
    current.notify(commandErrorText(result.error), "error");
    return false;
  }
  current.setSelection(rootIds);
  if (place) current.canvas?.current?.reveal(place.bounds);
  return true;
}

/** Waits until the editor shows the change just made, so that the next step counts on the new document. Gives up after half a second. */
async function shown(latest: React.RefObject<EditorClipboardOptions>, before: Document | undefined): Promise<void> {
  for (let turn = 0; turn < 50 && latest.current.document === before; turn += 1) await new Promise((next) => setTimeout(next, 10));
}

/** Text from outside has no colour of its own: it takes the one that can be read where it lands. */
function withInk(operations: readonly Operation[], place: PastePlace | undefined): Operation[] {
  const ink = place?.ink;
  return operations.map((operation) =>
    ink && operation.kind === "CreateNode" && operation.node.kind === "text" ? { ...operation, node: { ...operation.node, paint: ink } } : operation,
  );
}

export function useEditorClipboard(options: EditorClipboardOptions): EditorClipboardController {
  const { t } = useI18n();
  const latest = React.useRef(options);
  latest.current = options;
  const [parentPrompt, setParentPrompt] = React.useState<ParentPromptState | null>(null);
  const [componentPrompt, setComponentPrompt] = React.useState<ComponentPromptState | null>(null);

  const storeAsset = React.useCallback(
    async (entry: AssetEntry, bytes: Uint8Array): Promise<boolean> => {
      const opts = latest.current;
      if (opts.assets.some((asset) => asset.sha256 === entry.sha256)) return true;
      if (opts.assetPersistence) {
        const saved = await opts.assetPersistence.save({
          bytes,
          sha256: entry.sha256,
          mimeType: entry.mime_type,
        });
        if (!saved.ok) {
          opts.notify(tr("clip.storeFailed"), "error");
          return false;
        }
        const loaded = saved.value;
        opts.rememberAsset(
          {
            id: `asset-${loaded.sha256.slice(0, 8)}`,
            sha256: loaded.sha256,
            mime_type: loaded.mimeType,
            byte_size: loaded.byteSize,
            width: loaded.width ?? undefined,
            height: loaded.height ?? undefined,
            license: loaded.license ?? undefined,
            source: loaded.source ?? undefined,
            url: assetDataUrl(loaded.mimeType, loaded.bytes),
          },
          loaded.bytes,
        );
        return true;
      }
      opts.rememberAsset(
        {
          id: `asset-${entry.sha256.slice(0, 8)}`,
          sha256: entry.sha256,
          mime_type: entry.mime_type,
          byte_size: bytes.byteLength,
          width: entry.dimensions.width || undefined,
          height: entry.dimensions.height || undefined,
          url: assetDataUrl(entry.mime_type, bytes),
        },
        bytes,
      );
      return true;
    },
    [],
  );

  const executeStructuralPaste = React.useCallback(
    async (
      payload: ClipboardPayload,
      pasteOptions: {
        mode: PastePlanMode;
        parentId?: string | null;
        componentChoices?: Record<string, ComponentConflictChoice>;
        assetBytes?: Record<string, Uint8Array>;
        zoom?: number;
      },
    ): Promise<void> => {
      const opts = latest.current;
      if (!opts.canEdit || !opts.document || !opts.pageId) return;
      const page = pageOf(opts.document, opts.pageId);
      const sources = payload.source.document_id === opts.document.manifest.document_id.value ? payload.subtrees.map(({ root }) => root.id.value) : [];
      const place = opts.canvas?.current?.pastePlace({
        layers: payload.subtrees.map(({ root, page_place }) => ({ geometry: root.geometry, drawn: page_place })),
        sources,
        mode: pasteOptions.mode === "in-place" ? "same" : "kept",
        ...(pasteOptions.parentId !== undefined ? { parentId: pasteOptions.parentId } : {}),
      });
      const parentId = place ? place.parentId : parentWithoutCanvas(page, opts.selection, sources, pasteOptions.parentId);
      const plan = planClipboardPaste({
        labels: pasteLabels(),
        document: opts.document,
        pageId: opts.pageId,
        payload,
        parentId,
        mode: pasteOptions.mode,
        componentChoices: pasteOptions.componentChoices,
        targetAssetHashes: opts.assets.map((asset) => asset.sha256),
        targetFontBytes: (opts.document.fonts ?? []).reduce(
          (total, font) => total + (opts.assets.find((asset) => asset.sha256 === font.sha256)?.byte_size ?? 0),
          0,
        ),
        idFactory: createId,
        ...(pasteOptions.zoom !== undefined ? { zoom: pasteOptions.zoom } : {}),
      });
      if (!plan.ok) {
        if (plan.code === "COMPONENT_CONFLICT") {
          setComponentPrompt({
            payload,
            conflicts: plan.conflicts ?? [],
            mode: pasteOptions.mode,
            parentId,
            assetBytes: pasteOptions.assetBytes ?? {},
            choices: {},
          });
          return;
        }
        if (plan.code === "LOCKED_TARGET") {
          setParentPrompt({
            payload,
            choices: plan.parent_choices ?? [],
            mode: pasteOptions.mode,
            ...(pasteOptions.componentChoices !== undefined
              ? { componentChoices: pasteOptions.componentChoices }
              : {}),
            assetBytes: pasteOptions.assetBytes ?? {},
          });
          return;
        }
        opts.notify(coreMessageText(plan.message), "error");
        return;
      }
      const storedHashes = new Set(opts.assets.map((asset) => asset.sha256));
      const fonts = new Map(plan.operations.flatMap((op) => (op.kind === "AddProjectFont" ? [[op.font.sha256, op.font.family] as const] : [])));
      const lost = new Set<string>();
      for (const [hash, entry] of Object.entries(plan.assets)) {
        if (storedHashes.has(hash)) continue;
        const resolved = await resolveAssetBytes(hash, pasteOptions.assetBytes?.[hash] ?? opts.assetBytes[hash]);
        if (!resolved.ok) {
          // A font whose file cannot be had is named, and the layers are pasted without it.
          if (fonts.has(hash)) {
            lost.add(hash);
            continue;
          }
          // So are they without the picture of a fill; only an image layer is nothing without its file.
          if (!plan.used_asset_hashes.includes(hash)) continue;
          opts.notify(resolved.message, "error");
          return;
        }
        const stored = await storeAsset(entry, resolved.bytes);
        if (!stored) return;
        storedHashes.add(hash);
      }
      const current = latest.current;
      if (!current.onCommand) {
        current.notify(tr("clip.commandMissing"), "error");
        return;
      }
      const rootIds = plan.root_ids.map((id) => id.value);
      const operations = plan.operations.filter((op) => !(op.kind === "AddProjectFont" && lost.has(op.font.sha256)));
      if (!applyPaste(current, opts.document, operations, rootIds, page, place)) return;
      const said = place?.parentName
        ? tr("clip.pastedInto", { name: place.parentName })
        : plan.mode === "in-place" ? tr("clip.pastedInPlace") : tr("clip.pasted");
      const missing = [...plan.missing_fonts, ...[...lost].map((hash) => fonts.get(hash)!)];
      // Layers, those of components too, whose fill or stroke names a picture the project did not get.
      const written = operations.flatMap((op) => (op.kind === "CreateNode" ? [op.node] : op.kind === "CreateComponent" ? op.component.nodes : op.kind === "UpdateComponent" ? (op.patch.nodes ?? []) : []));
      const bare = [...new Set(written.filter((node) => [...pictureRefs(node)].some((hash) => !storedHashes.has(hash))).map((node) => node.name))].sort();
      const notes = [
        ...(missing.length > 0 ? [tr("clip.fontsMissing", { names: missing.join(", ") })] : []),
        ...(bare.length > 0 ? [tr("clip.picturesMissing", { names: bare.join(", ") })] : []),
        // What a set of variants could not bring or take is said too (V5-F10).
        ...(payload.sets_left_out ? [tr("clip.setsLeftOut", { names: payload.sets_left_out.join(", ") })] : []),
        ...(plan.variants_outside_set ?? []).map((variant) => tr("clip.variantOutside", { name: variant.name, set: variant.set_name })),
      ];
      current.notify([said, ...notes].join(" "), notes.length === 0 ? "done" : "error");
      await shown(latest, current.document);
    },
    [storeAsset],
  );

  const tryStructuralItems = React.useCallback(
    async (items: readonly SystemClipboardRawItem[]): Promise<boolean> => {
      for (const item of items) {
        if (item.kind !== "text") continue;
        const parsed = parseClipboardPayload(item.text);
        if (parsed.ok) {
          await executeStructuralPaste(parsed.payload, {
            mode: "default",
            assetBytes: sessionBytesFor(parsed.payload),
          });
          return true;
        }
        // Layers of this app that cannot be read are not text for a text layer.
        if (parsed.reason !== "not-structural") {
          latest.current.notify(tr("clip.unreadable"), "error");
          return true;
        }
        const style = parseClipboardStyle(item.text);
        if (style) {
          setSessionStyleClipboard(style);
          latest.current.notify(tr("clip.hasStyle"));
          return true;
        }
      }
      return false;
    },
    [executeStructuralPaste],
  );

  const importAndPaste = React.useCallback(
    async (items: readonly SystemClipboardRawItem[]): Promise<void> => {
      const opts = latest.current;
      if (!opts.canEdit || !opts.document || !opts.pageId) return;
      if (await tryStructuralItems(items)) return;
      const read = await Promise.all(items.map(readPasted));
      const imported = await importSystemClipboard(read.flatMap(({ item }) => item ?? []), { labels: pasteLabels() });
      const reasons = [
        // One of several files is named, so that it is clear which one did not come in.
        ...read.flatMap(({ refused }, index) => {
          const from = items[index]!;
          return refused ? [items.length > 1 && from.kind === "file" && from.name ? `${from.name}: ${refused}` : refused] : [];
        }),
        ...imported.rejected.flatMap(({ kind }) => (REFUSED[kind] ? [tr(REFUSED[kind])] : [])),
      ].filter((reason, index, all) => all.indexOf(reason) === index).join(" ");
      if (imported.accepted.length === 0) {
        opts.notify(reasons ? tr("clip.rejected", { reasons }) : tr("clip.unsupported"), "error");
        return;
      }
      // The core names pasted layers without a file name in one language; the layer list is read by a person.
      const target = opts.document.manifest.pages.find((page) => page.id.value === opts.pageId);
      let texts = target?.nodes.filter((node) => node.kind === "text").length ?? 0;
      const files = new Set(items.map((item) => (item.kind === "file" ? item.name?.trim() : undefined)));
      const named = imported.accepted.map((entry) => {
        if (entry.kind === "text") return { ...entry, name: tr("layer.defaultName.text", { n: (texts += 1) }) };
        if (entry.kind === "bitmap" && !files.has(entry.name)) return { ...entry, name: tr("layer.defaultName.image") };
        return entry;
      });
      // Several things from one clipboard lie in a row of steps, so that each one can be taken.
      const place = opts.canvas?.current?.pastePlace({
        layers: named.map(({ width, height }, index) => ({ geometry: { x: index * 16, y: index * 16, width, height, rotation: 0 } })),
        mode: "free",
      });
      const parentId = place ? place.parentId : parentWithoutCanvas(target, opts.selection, [], undefined);
      const plan = planSystemClipboardPaste({
        labels: pasteLabels(),
        document: opts.document,
        pageId: opts.pageId,
        entries: named,
        ...(parentId !== null ? { parentId } : {}),
        idFactory: createId,
        targetAssetHashes: opts.assets.map((asset) => asset.sha256),
      });
      if (!plan.ok) {
        opts.notify(coreMessageText(plan.message), "error");
        return;
      }
      const storedHashes = new Set(opts.assets.map((asset) => asset.sha256));
      for (const [hash, entry] of Object.entries(plan.assets)) {
        if (storedHashes.has(hash)) continue;
        const bytes = plan.asset_bytes[hash];
        if (!bytes) {
          opts.notify(tr("clip.missingBytes", { hash: hash.slice(0, 8) }), "error");
          return;
        }
        const stored = await storeAsset(entry, bytes);
        if (!stored) return;
        storedHashes.add(hash);
      }
      const current = latest.current;
      if (!current.onCommand) {
        current.notify(tr("clip.commandMissing"), "error");
        return;
      }
      const rootIds = plan.root_ids.map((id) => id.value);
      if (!applyPaste(current, opts.document, withInk(plan.operations, place), rootIds, target, place)) return;
      const labels: Record<string, string> = {
        text: tr("clip.kind.text"),
        bitmap: tr("clip.kind.bitmap"),
        svg: tr("clip.kind.svg"),
      };
      let message = tr("clip.pastedSystem", { kinds: plan.order.map((kind) => labels[kind]).join(", ") });
      for (const note of new Set(read.flatMap((entry) => entry.notes ?? []))) message += ` ${note}`;
      if (reasons) message += tr("clip.rejectedSuffix", { reasons });
      current.notify(message, reasons ? "info" : "done");
      await shown(latest, current.document);
    },
    [storeAsset, tryStructuralItems],
  );

  /**
   * Begins a copy of the selection as it is now. The rest of it, which runs in the line, answers what was copied,
   * where the copy is, and what to say about it.
   */
  const beginCopy = React.useCallback((): (() => Promise<{ held: "system" | "window" | "nowhere"; message: string; copied: Copied }>) => {
    const opts = latest.current;
    const { document, pageId } = opts;
    if (!document || !pageId || opts.selection.length === 0) return async () => ({ held: "nowhere", message: tr("clip.selectToCopy"), copied: null });
    // In the key press itself: see there.
    const system = openSystemClipboardText();
    const pagePlaces = opts.canvas?.current?.pagePlaces(opts.selection);
    const collect = (loaded: readonly LoadedAsset[]): SessionStructureClipboard => {
      const manifest = manifestFromAssets(opts.assets);
      for (const asset of loaded) {
        if (manifest[asset.sha256]) continue;
        manifest[asset.sha256] = {
          sha256: asset.sha256,
          mime_type: asset.mimeType,
          byte_size: asset.byteSize,
          dimensions: { width: asset.width ?? 0, height: asset.height ?? 0 },
          ...(asset.license !== null ? { license: asset.license } : {}),
          ...(asset.source !== null ? { source: asset.source } : {}),
        };
      }
      const payload = serializeClipboard(document, pageId, opts.selection, { assets: manifest, ...(pagePlaces ? { pagePlaces } : {}) });
      const asset_bytes: Record<string, Uint8Array> = {};
      for (const hash of Object.keys(payload.assets)) {
        const bytes = opts.assetBytes[hash] ?? loaded.find((asset) => asset.sha256 === hash)?.bytes;
        if (bytes) asset_bytes[hash] = bytes;
      }
      return { payload, asset_bytes };
    };
    // The editor has the files of the project as a rule. Reading them all again takes long in a project with many
    // pictures, so that is done only for a copy that needs one which is not here yet.
    let here: SessionStructureClipboard | null = null;
    try {
      here = collect([]);
    } catch {
      // An image layer whose file is not here yet.
    }
    const complete = here && [...pictureRefs(here.payload), ...(here.payload.fonts ?? []).map((font) => font.sha256)].every((hash) => here.asset_bytes[hash]);
    const loading = complete ? undefined : opts.assetPersistence?.load();
    loading?.catch(() => undefined);
    return async () => {
      try {
        const loaded = await loading;
        const copied = here && !loaded?.ok ? here : collect(loaded?.ok ? loaded.value.assets : []);
        const { payload, asset_bytes: assetBytes } = copied;
        setSessionStructureClipboard(copied);
        const ok = await system.give(serializeClipboardPayload(payload));
        noteSystemCopy(ok);
        // D28: hand the image bytes to other tabs of this app (same-origin scratch store).
        const shareResult = await shareClipboardAssets(
          Object.entries(assetBytes).map(([sha256, bytes]) => ({
            sha256,
            mime_type: payload.assets[sha256]?.mime_type ?? "application/octet-stream",
            bytes,
          })),
        );
        const done = ok ? tr("clip.copied") : tr("clip.systemUnavailable");
        const message = payload.sets_left_out ? `${done} ${tr("clip.setsLeftOut", { names: payload.sets_left_out.join(", ") })}` : done;
        return {
          copied,
          held: ok ? "system" : "window",
          message:
            shareResult.tooLarge.length > 0
              ? `${message} ${tr("clip.shareTooLarge", { count: String(shareResult.tooLarge.length), limit: String(MAX_ASSET_BYTES / (1024 * 1024)) })}`
              : message,
        };
      } catch {
        system.giveUp();
        return { held: "nowhere", message: tr("clip.copyFailed"), copied: null };
      }
    };
  }, []);

  const copy = React.useCallback((): void => {
    if (!latest.current.canEdit) return;
    const level = { system: "done", window: "info", nowhere: latest.current.selection.length === 0 ? "info" : "error" } as const;
    const finish = beginCopy();
    copyInLine(async () => {
      const { held, message, copied } = await finish();
      latest.current.notify(message, level[held]);
      return copied;
    });
  }, [beginCopy]);

  /** The layers go only when the clipboard has them: a cut that was refused leaves everything as it was. */
  const cut = React.useCallback((): void => {
    const { document: before, pageId, selection, canEdit, notify } = latest.current;
    const page = before && pageId !== undefined ? pageOf(before, pageId) : undefined;
    if (!canEdit || !page) return;
    const ids = topmostIds(page, selection);
    if (ids.length === 0) return notify(tr("clip.selectToCut"));
    const nodes = byId(page.nodes);
    for (const id of ids) {
      const block = selectionBlockIn(nodes, id);
      if (!block.ok) return notify(describeSelectionBlock(page, id, block.reason), "error");
    }
    const finish = beginCopy();
    copyInLine(async () => {
      const { held, message, copied } = await finish();
      if (held !== "system") {
        notify(held === "window" ? tr("clip.cutRefused") : message, "error");
        return copied;
      }
      const current = latest.current;
      // The same cut pressed twice: the first one has taken the layers.
      const there = ids.filter((id) => !current.document || findPageNode(current.document, id));
      if (there.length === 0) return copied;
      const result = current.onCommand?.({
        expected_revision: current.document?.manifest.revision ?? before!.manifest.revision,
        operations: there.map((id) => ({ kind: "DeleteNode", id: { value: id } })),
      });
      if (!result?.ok) {
        notify(result ? commandErrorText(result.error) : tr("clip.commandMissing"), "error");
        return copied;
      }
      current.setSelection([]);
      notify(tr("clip.cut", { layers: pluralLayers(there.length) }), "done");
      await shown(latest, current.document);
      return copied;
    });
  }, [beginCopy]);

  /**
   * A paste pressed before the copy has ended waits for it: the system clipboard still holds something older then.
   * Answers false when nothing is under way, so that the paste begins at once; a browser may ask for that.
   */
  const pasteAfterCopy = React.useCallback((mode: PastePlanMode, otherwise: () => Promise<void>): boolean => {
    if (!clipboardBusy()) return false;
    const running = runningCopy();
    void inClipboardLine(async () => {
      try {
        const copied = await running;
        if (copied === "style" && mode === "default") latest.current.notify(tr("clip.hasStyle"));
        else if (copied && copied !== "style") await executeStructuralPaste(copied.payload, { mode, assetBytes: copied.asset_bytes });
        else await otherwise();
      } catch {
        latest.current.notify(tr("clip.pasteFailed"), "error");
      }
    });
    return true;
  }, [executeStructuralPaste]);

  const paste = React.useCallback((): void => {
    const now = async (): Promise<void> => {
      const opts = latest.current;
      if (opts.viewOpen?.()) return;
      if (!opts.canEdit || !opts.document || !opts.pageId) return;
      const read = newerSessionStructure() ? null : await readSystemClipboardItems();
      if (read?.state === "items") {
        await importAndPaste(read.items);
        return;
      }
      const session = getSessionStructureClipboard();
      if (session) {
        await executeStructuralPaste(session.payload, {
          mode: "default",
          assetBytes: session.asset_bytes,
        });
        return;
      }
      sayNothingRead(opts, read, tr("clip.empty"));
    };
    if (!pasteAfterCopy("default", now)) void now();
  }, [executeStructuralPaste, importAndPaste, pasteAfterCopy]);

  const pasteInPlace = React.useCallback((): void => {
    const now = async (): Promise<void> => {
      const opts = latest.current;
      if (opts.viewOpen?.()) return;
      if (!opts.canEdit || !opts.document || !opts.pageId) return;
      const read = newerSessionStructure() ? null : await readSystemClipboardItems();
      if (read?.state === "items") {
        for (const item of read.items) {
          if (item.kind !== "text") continue;
          const parsed = parseClipboardPayload(item.text);
          if (parsed.ok) {
            await executeStructuralPaste(parsed.payload, {
              mode: "in-place",
              assetBytes: sessionBytesFor(parsed.payload),
            });
            return;
          }
          if (parsed.reason !== "not-structural") {
            opts.notify(tr("clip.unreadable"), "error");
            return;
          }
        }
      }
      const session = getSessionStructureClipboard();
      if (session) {
        await executeStructuralPaste(session.payload, {
          mode: "in-place",
          assetBytes: session.asset_bytes,
        });
        return;
      }
      sayNothingRead(opts, read, tr("clip.noInPlace"), tr("clip.refusedInPlace"));
    };
    if (!pasteAfterCopy("in-place", now)) void now();
  }, [executeStructuralPaste, pasteAfterCopy]);

  const copyStyle = React.useCallback((): void => {
    const opts = latest.current;
    if (!opts.canEdit || !opts.document) return;
    if (opts.selection.length === 0) {
      opts.notify(tr("clip.selectToCopyStyle"));
      return;
    }
    const source = findPageNode(opts.document, opts.selection[0]!);
    if (!source) {
      opts.notify(tr("clip.layerNotFound"));
      return;
    }
    const style: ClipboardStyle = copyNodeStyle(source, opts.document);
    copySessionStyle(style);
    const system = openSystemClipboardText();
    copyInLine(async () => {
      const ok = await system.give(serializeClipboardStyle(style));
      opts.notify(
        ok
          ? tr("clip.styleCopied")
          : tr("clip.styleSystemUnavailable"),
        ok ? "done" : "info",
      );
      return "style";
    });
  }, []);

  const pasteStyle = React.useCallback((): void => {
    void (async () => {
      const opts = latest.current;
      if (!opts.canEdit || !opts.document) return;
      let style = getSessionStyleClipboard();
      let refused = false;
      if (!style) {
        const read = await readSystemClipboardItems();
        refused = read.state === "refused";
        for (const item of read.state === "items" ? read.items : []) {
          if (item.kind !== "text") continue;
          const parsed = parseClipboardStyle(item.text);
          if (parsed) {
            style = parsed;
            setSessionStyleClipboard(parsed);
            break;
          }
        }
      }
      if (!style) {
        sayNothingRead(opts, refused ? { state: "refused" } : null, tr("clip.noStyle"), tr("clip.refusedStyle", { keys: formatShortcut("Mod+V") ?? "" }));
        return;
      }
      if (opts.selection.length === 0) {
        opts.notify(tr("clip.selectToPasteStyle"));
        return;
      }
      // A locked or hidden layer among several keeps its style, and the message counts it.
      const page = opts.document.manifest.pages.find((candidate) => candidate.nodes.some((node) => node.id.value === opts.selection[0]));
      const split = page && opts.selection.length > 1 ? splitChangeable(page, opts.selection) : { ids: opts.selection, leftOut: [] };
      if (split.ids.length === 0) {
        opts.notify(leftOutText(getLocaleSnapshot(), split.leftOut.length));
        return;
      }
      const plan = buildApplyStyleOperations(opts.document, style, split.ids);
      if (!plan.ok) {
        opts.notify(coreMessageText(plan.message), "error");
        return;
      }
      const said = pasteStyleMessage(plan);
      if (plan.operations.length === 0) {
        // Parts not taken are the reason; without one, there was nothing in the style for these layers.
        const reason = plan.applications.some((application) => application.skipped.length > 0);
        opts.notify(reason ? said.text : tr("clip.noStyleFields"), "info");
        return;
      }
      const result = opts.onCommand?.({
        expected_revision: opts.document.manifest.revision,
        operations: plan.operations,
      });
      if (!result) {
        opts.notify(tr("clip.commandMissing"), "error");
        return;
      }
      if (!result.ok) {
        opts.notify(commandErrorText(result.error), "error");
        return;
      }
      opts.notify(withLeftOut(getLocaleSnapshot(), said.text, split.leftOut.length), said.level);
    })();
  }, []);

  React.useEffect(followStylesOfOtherTabs, []);

  React.useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const opts = latest.current;
      if (!opts.canEdit || !opts.document || !opts.pageId) return;
      if (isEditablePasteTarget(event.target)) return;
      // Behind the components view there is no canvas a person can see: leave the paste alone.
      if (opts.viewOpen?.()) return;
      const data = event.clipboardData;
      if (!data) return;
      event.preventDefault();
      // What the event holds can be read only now, before any waiting.
      const reading = collectPasteEventData(data);
      reading.catch(() => undefined);
      const now = async (): Promise<void> => {
        try {
          const newer = newerSessionStructure();
          if (newer) {
            await executeStructuralPaste(newer.payload, { mode: "default", assetBytes: newer.asset_bytes });
            return;
          }
          const collected = await reading;
          if (await tryStructuralItems(collected.rawItems)) return;
          if (collected.rawItems.length === 0) {
            const session = getSessionStructureClipboard();
            if (session) {
              await executeStructuralPaste(session.payload, {
                mode: "default",
                assetBytes: session.asset_bytes,
              });
              return;
            }
            latest.current.notify(tr("clip.empty"));
            return;
          }
          await importAndPaste(collected.rawItems);
        } catch (error) {
          latest.current.notify(tr("clip.pasteFailed"), "error");
        }
      };
      if (!pasteAfterCopy("default", now)) void now();
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [executeStructuralPaste, importAndPaste, pasteAfterCopy, tryStructuralItems]);

  const actions = React.useMemo<ClipboardCommandActions>(
    () => ({ copy, cut, paste, pasteInPlace, copyStyle, pasteStyle }),
    [copy, cut, paste, pasteInPlace, copyStyle, pasteStyle],
  );

  const parentDialog = parentPrompt ? (
    <EditorDialog open title={t("clip.parentTitle")} onClose={() => setParentPrompt(null)}>
      <h2>{t("clip.parentTitle")}</h2>
      <p role="status">{t("clip.parentBody")}</p>
      <div>
        {parentPrompt.choices.map((choice, index) => (
          <Button
            key={choice.id?.value ?? "page-root"}
            type="button"
            variant="ghost"
            size="compact"
            autoFocus={index === 0}
            onClick={() => {
              const prompt = parentPrompt;
              setParentPrompt(null);
              void executeStructuralPaste(prompt.payload, {
                mode: prompt.mode,
                parentId: choice.id ? choice.id.value : null,
                componentChoices: prompt.componentChoices,
                assetBytes: prompt.assetBytes,
              });
            }}
          >
            {choice.id ? choice.name : t("clip.pageRoot")}
          </Button>
        ))}
        <Button type="button" variant="ghost" size="compact" onClick={() => setParentPrompt(null)}>
          {t("sections.cancel")}
        </Button>
      </div>
    </EditorDialog>
  ) : null;

  const componentDialog = componentPrompt ? (
    <EditorDialog open title={t("clip.componentTitle")} onClose={() => setComponentPrompt(null)}>
      <h2>{t("clip.componentTitle")}</h2>
      <p role="status">
        {t("clip.componentBody")}
      </p>
      <ul>
        {componentPrompt.conflicts.map((conflict, index) => (
          <li key={conflict.component_id}>
            <p>
              {t("clip.conflictRow", { name: conflict.name, existing: conflict.existing_name })}
              {componentPrompt.choices[conflict.component_id]
                ? t("clip.chosen", {
                    choice:
                      componentPrompt.choices[conflict.component_id] === "use-existing"
                        ? t("clip.useExistingChoice")
                        : t("clip.keepBothChoice"),
                  })
                : ""}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="compact"
              autoFocus={index === 0}
              onClick={() => chooseComponent(conflict.component_id, "use-existing")}
            >
              {t("clip.useExisting", { name: conflict.existing_name })}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="compact"
              onClick={() => chooseComponent(conflict.component_id, "keep-both")}
            >
              {t("clip.keepBoth", { name: conflict.name })}
            </Button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="ghost" size="compact" onClick={() => setComponentPrompt(null)}>
        {t("sections.cancel")}
      </Button>
    </EditorDialog>
  ) : null;

  function chooseComponent(componentId: string, choice: ComponentConflictChoice): void {
    const prompt = componentPrompt;
    if (!prompt) return;
    const choices = { ...prompt.choices, [componentId]: choice };
    const unresolved = prompt.conflicts.filter((conflict) => !choices[conflict.component_id]);
    if (unresolved.length > 0) {
      setComponentPrompt({ ...prompt, choices });
      return;
    }
    setComponentPrompt(null);
    void executeStructuralPaste(prompt.payload, {
      mode: prompt.mode,
      parentId: prompt.parentId,
      componentChoices: choices,
      assetBytes: prompt.assetBytes,
    });
  }

  return {
    actions,
    dialog: (
      <>
        {parentDialog}
        {componentDialog}
      </>
    ),
  };
}
