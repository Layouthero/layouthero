// Context preview and consent binding — AI02.
// Builds the actual list of fields, thumbnails and texts that will be sent,
// excludes unchecked/private layers, hashes the context and binds consent to
// that hash. A context hash mismatch invalidates the consent.

import {
  canonicalJson,
  effectiveArtworkTheme,
  resolveToken,
  sha256Hex,
  yieldTask,
  textAlignOf,
  textLetterSpacingOf,
  textLanguageOf,
  type TextLanguage,
  textLineHeightOf,
  withheldLayerIds,
  type Document,
  type Node,
  type TextAlign,
  itemPlaces,
  itemTokenUses,
  nodeTokenRefs,
  privateLibrary,
  tokenAliasTargets,
} from "@layouthero/core";

export type ContextProvenanceSource = "document" | "file" | "comment" | "mcp";
export type ContextAuthority = "data";

export interface ContextItemBase {
  id: string;
  kind: string;
  label: string;
  node_id?: string;
  layer_id?: string;
  provenance: ContextProvenanceSource;
  authority: ContextAuthority;
  mandatory: boolean;
  tokens: number;
  digest: string;
}

export interface ContextFieldItem extends ContextItemBase {
  kind: "field";
  field: string;
  value: unknown;
}

export interface ContextTextItem extends ContextItemBase {
  kind: "text";
  field: "characters";
  text: string;
  font_size?: number;
  font_id?: string;
  align?: TextAlign;
  line_height?: number;
  letter_spacing?: number;
  language?: TextLanguage;
}

export interface ContextThumbnailItem extends ContextItemBase {
  kind: "thumbnail";
  asset_ref: string;
  width: number;
  height: number;
  hash: string;
  media_type: string;
}

export interface ContextTokenItem extends ContextItemBase {
  kind: "token";
  token_id: string;
  token: unknown;
}

export interface ContextExternalItem extends ContextItemBase {
  kind: "external";
  source: "file" | "comment" | "mcp";
  text: string;
}

export type ContextPreviewItem =
  | ContextFieldItem
  | ContextTextItem
  | ContextThumbnailItem
  | ContextTokenItem
  | ContextExternalItem;

export interface ContextPreviewLayer {
  id: string;
  label: string;
  included: boolean;
  private: boolean;
}

export interface ContextPreview {
  schema: "layouthero.context-preview.v1";
  document_id: string;
  revision: number;
  layers: ContextPreviewLayer[];
  fields: ContextFieldItem[];
  thumbnails: ContextThumbnailItem[];
  texts: ContextTextItem[];
  tokens: ContextTokenItem[];
  external: ContextExternalItem[];
  items: ContextPreviewItem[];
  total_tokens: number;
  context_hash: string;
}

export interface ContextExternalContextEntry {
  id: string;
  source: "file" | "comment" | "mcp";
  label: string;
  text: string;
  mandatory?: boolean;
}

export interface ContextPreviewInput {
  document: Document;
  selection: {
    frameIds: string[];
    tokenIds?: string[];
    /**
     * Also list the design tokens an edit of the included layers may bind: name, type and value only.
     * Tokens the included layers use come first. A token only excluded layers use is left out.
     */
    relevantTokens?: boolean;
    includeThumbnails?: boolean;
  };
  /** Layers unchecked by the user (their whole subtree is excluded). */
  excludedLayerIds?: string[];
  /** Layers flagged private by the UI/policy. */
  privateLayerIds?: string[];
  /** Optional non-document context (files, comments, MCP data) marked as untrusted data. */
  external?: ContextExternalContextEntry[];
  /** Item ids that must always remain in the context (used by the budget balancer). */
  mandatory_ids?: string[];
  /** Optional per-text character limit; defaults to 2000 characters. */
  maxTextChars?: number;
}

const DEFAULT_MAX_TEXT_CHARS = 2000;
const NODE_FIELDS = [
  "kind",
  "name",
  "visible",
  "geometry",
  "layout",
  "size_mode",
  "paint",
  "shape",
  "opacity",
  "semantic_role",
  "element",
  "accessibility",
  "component_ref",
  "token_bindings",
  "variant",
  "slot",
  // These decide what a layer shows in place of its own values.
  "variant_tokens",
  "modes",
  "style",
  "effect_style",
  "placement",
  "grid_span",
  "stack_order",
  "align_self",
  "margin",
  "keeps_space",
  "size_rel",
  "own_size",
  "grid_cell",
  "width_overrides",
] as const;

/** Rough estimate (~4 characters per token). Always present it as an estimate. */
export function estimateTokensFromText(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function estimateValueTokens(value: unknown): number {
  return estimateTokensFromText(canonicalJson(value));
}

function mediaTypeForAsset(assetRef: string): string {
  const lower = assetRef.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".gif")) return "image/gif";
  return "application/octet-stream";
}

function collectNodes(doc: Document): Map<string, Node> {
  const map = new Map<string, Node>();
  for (const page of doc.manifest.pages) {
    for (const node of page.nodes) map.set(node.id.value, node);
  }
  return map;
}

function rootAncestorId(node: Node, byId: Map<string, Node>): string {
  let current = node;
  const seen = new Set<string>([node.id.value]);
  while (current.parent_id) {
    const parent = byId.get(current.parent_id.value);
    if (!parent || seen.has(parent.id.value)) break;
    seen.add(parent.id.value);
    current = parent;
  }
  return current.id.value;
}

function collectSubtree(root: Node, byId: Map<string, Node>): Node[] {
  const ordered: Node[] = [];
  const visited = new Set<string>();
  const visit = (node: Node): void => {
    if (visited.has(node.id.value)) return;
    visited.add(node.id.value);
    ordered.push(node);
    for (const childId of node.children) {
      const child = byId.get(childId.value);
      if (child) visit(child);
    }
    // Include children linked through parent_id but missing from children[].
    for (const candidate of byId.values()) {
      if (candidate.parent_id?.value === node.id.value) visit(candidate);
    }
  };
  visit(root);
  return ordered;
}

export interface ContextTokenFacts {
  id: string;
  name: string;
  type: string;
  /** The value in the document's current theme, with aliases resolved. */
  value: unknown;
}

/** Name, type and value of the tokens relevant to `included` layers, the ones they use first. */
function relevantTokenFacts(doc: Document, included: ReadonlySet<string>, excluded: ReadonlySet<string>): ContextTokenFacts[] {
  const { tokens: gone, withoutWrites } = privateLibrary(doc, withAllInside(doc, excluded), false);
  const tokensById = new Map(doc.tokens.map((token) => [token.id.value, token]));
  const stylesById = new Map((doc.styles ?? []).map((style) => [style.id.value, style]));
  // What the layers of the request use: directly, through a saved style, or through a token that points at another.
  const using = new Set<string>();
  for (const node of withoutWrites.manifest.pages.flatMap((page) => page.nodes)) {
    if (!included.has(node.id.value)) continue;
    for (const { tokenId } of nodeTokenRefs(node, doc.tokens)) using.add(tokenId);
    for (const id of [node.style, node.effect_style]) for (const use of itemTokenUses(id ? stylesById.get(id) : undefined)) using.add(use.token_id);
  }
  for (const id of using) {
    const token = tokensById.get(id);
    if (token) for (const target of tokenAliasTargets(token)) using.add(target);
  }
  const theme = effectiveArtworkTheme(doc);
  const used: ContextTokenFacts[] = [];
  const available: ContextTokenFacts[] = [];
  for (const token of doc.tokens) {
    if (gone.has(token.id.value)) continue;
    const resolved = resolveToken(doc.tokens, token.id, theme);
    if (!resolved.ok) continue;
    const facts = { id: token.id.value, name: token.name, type: token.kind.kind, value: resolved.value.typed.value };
    (using.has(token.id.value) ? used : available).push(facts);
  }
  return [...used, ...available];
}

/** The excluded layers and all they contain, on pages and in components. */
function withAllInside(doc: Document, excluded: ReadonlySet<string>): Set<string> {
  const nodes = new Map([...doc.manifest.pages, ...doc.components].flatMap((owner) => owner.nodes).map((node) => [node.id.value, node]));
  const inside = new Map<string, boolean>();
  for (const start of nodes.keys()) {
    const path: string[] = [];
    let id: string | undefined = start;
    while (id !== undefined && !inside.has(id) && !excluded.has(id)) {
      inside.set(id, false);
      path.push(id);
      id = nodes.get(id)?.parent_id?.value;
    }
    if (id !== undefined && (excluded.has(id) || inside.get(id))) for (const passed of path) inside.set(passed, true);
  }
  return new Set([...excluded, ...[...inside].filter(([, held]) => held).map(([id]) => id)]);
}

function previewPayloadForHash(preview: Pick<ContextPreview, "schema" | "document_id" | "revision" | "layers" | "items">): unknown {
  return {
    schema: preview.schema,
    document_id: preview.document_id,
    revision: preview.revision,
    layers: preview.layers,
    items: preview.items,
  };
}

/** Recompute the context hash from the actual items currently in the preview. */
export async function computeContextPreviewHash(
  preview: Pick<ContextPreview, "schema" | "document_id" | "revision" | "layers" | "items">,
): Promise<string> {
  // Produces the exact same canonicalJson string while yielding between item slices on large documents.
  const payload = previewPayloadForHash(preview) as Pick<ContextPreview, "schema" | "document_id" | "revision" | "layers" | "items">;
  if (payload.items.length <= 250) {
    return sha256Hex(canonicalJson(payload));
  }
  const itemParts: string[] = [];
  for (let i = 0; i < payload.items.length; i += 250) {
    for (const item of payload.items.slice(i, i + 250)) {
      itemParts.push(canonicalJson(item));
    }
    if (i + 250 < payload.items.length) await yieldTask();
  }
  const json =
    `{"document_id":${canonicalJson(payload.document_id)},` +
    `"items":[${itemParts.join(",")}],` +
    `"layers":${canonicalJson(payload.layers)},` +
    `"revision":${canonicalJson(payload.revision)},` +
    `"schema":${canonicalJson(payload.schema)}}`;
  return sha256Hex(json);
}

/** Build the preview of the exact context that would be sent to the model. */
export async function buildContextPreview(input: ContextPreviewInput): Promise<ContextPreview> {
  const doc = input.document;
  const byId = collectNodes(doc);
  const excluded = new Set(input.excludedLayerIds ?? []);
  const privateSet = new Set(input.privateLayerIds ?? []);
  const mandatoryIds = new Set(input.mandatory_ids ?? []);
  const maxTextChars = input.maxTextChars ?? DEFAULT_MAX_TEXT_CHARS;
  // The words for a screen reader of a private or hidden layer are not sent, whatever the caller excludes.
  const unsaid = new Set(withheldLayerIds(doc));

  // Layer roots in document order.
  const layerRoots: Node[] = [];
  const seenRoots = new Set<string>();
  for (const page of doc.manifest.pages) {
    for (const rootId of page.ordered_root_ids) {
      const node = byId.get(rootId.value);
      if (node && !seenRoots.has(node.id.value)) {
        seenRoots.add(node.id.value);
        layerRoots.push(node);
      }
    }
  }
  for (const node of byId.values()) {
    if (node.parent_id === null && !seenRoots.has(node.id.value)) {
      seenRoots.add(node.id.value);
      layerRoots.push(node);
    }
  }

  const selectedLayerIds = new Set<string>();
  for (const frameId of input.selection.frameIds) {
    const node = byId.get(frameId);
    if (!node) continue;
    const top = rootAncestorId(node, byId);
    selectedLayerIds.add(top);
    selectedLayerIds.add(frameId);
  }

  const layers: ContextPreviewLayer[] = layerRoots.map((root) => ({
    id: root.id.value,
    label: root.name,
    included: selectedLayerIds.has(root.id.value) && !excluded.has(root.id.value),
    private: privateSet.has(root.id.value) || root.semantic_role === "private",
  }));

  const items: ContextPreviewItem[] = [];
  const visitedNodes = new Set<string>();

  const addNodeItems = async (node: Node, layerId: string): Promise<void> => {
    if (visitedNodes.has(node.id.value)) return;
    visitedNodes.add(node.id.value);

    const places = itemPlaces(node.surface);
    for (const field of [...NODE_FIELDS, "items" as const]) {
      // Of the appearance only the names of its items go out, so that a token can be bound to one.
      const value = field === "items" ? (places.length > 0 ? places : undefined) : (node as unknown as Record<string, unknown>)[field];
      if (value === undefined) continue;
      if (field === "accessibility" && (unsaid.has(node.id.value) || privateSet.has(node.id.value))) continue;
      const itemId = `field:${node.id.value}:${field}`;
      const cloned = structuredClone(value) as unknown;
      items.push({
        id: itemId,
        kind: "field",
        field,
        label: `field ${field}`,
        node_id: node.id.value,
        layer_id: layerId,
        value: cloned,
        provenance: "document",
        authority: "data",
        mandatory: mandatoryIds.has(itemId),
        tokens: estimateValueTokens(cloned),
        digest: await sha256Hex(canonicalJson(cloned)),
      });
    }

    if (node.text && typeof node.text.characters === "string") {
      const fullText = node.text.characters;
      const text =
        fullText.length > maxTextChars
          ? `${fullText.slice(0, maxTextChars)}…`
          : fullText;
      const itemId = `text:${node.id.value}:characters`;
      const fontSize = typeof node.text.font_size === "number" ? node.text.font_size : undefined;
      const fontId = typeof node.text.font_id === "string" ? node.text.font_id : undefined;
      const align = textAlignOf(node.text);
      const lineHeight = textLineHeightOf(node.text);
      const letterSpacing = textLetterSpacingOf(node.text);
      const language = textLanguageOf(node.text);
      const paragraph = {
        ...(align !== undefined ? { align } : {}),
        ...(lineHeight !== undefined ? { line_height: lineHeight } : {}),
        ...(letterSpacing !== undefined ? { letter_spacing: letterSpacing } : {}),
        ...(language !== undefined ? { language } : {}),
      };
      items.push({
        id: itemId,
        kind: "text",
        field: "characters",
        label: `text ${node.name}`,
        node_id: node.id.value,
        layer_id: layerId,
        text,
        ...(fontSize !== undefined ? { font_size: fontSize } : {}),
        ...(fontId !== undefined ? { font_id: fontId } : {}),
        ...paragraph,
        provenance: "document",
        authority: "data",
        mandatory: mandatoryIds.has(itemId),
        tokens: estimateTokensFromText(text),
        digest: await sha256Hex(
          canonicalJson({ text, font_size: fontSize ?? null, font_id: fontId ?? null, ...paragraph }),
        ),
      });
    }

    if (
      input.selection.includeThumbnails !== false &&
      typeof node.asset_ref === "string" &&
      node.asset_ref.length > 0
    ) {
      const itemId = `thumb:${node.id.value}:asset`;
      const hash = await sha256Hex(node.asset_ref);
      items.push({
        id: itemId,
        kind: "thumbnail",
        label: `thumbnail ${node.name}`,
        node_id: node.id.value,
        layer_id: layerId,
        asset_ref: node.asset_ref,
        width: node.geometry.width,
        height: node.geometry.height,
        hash,
        media_type: mediaTypeForAsset(node.asset_ref),
        provenance: "document",
        authority: "data",
        mandatory: mandatoryIds.has(itemId),
        tokens: estimateValueTokens({ asset_ref: node.asset_ref, width: node.geometry.width, height: node.geometry.height }),
        digest: hash,
      });
    }
  };

  let processedNodes = 0;
  for (const frameId of input.selection.frameIds) {
    const frame = byId.get(frameId);
    if (!frame) continue;
    const layerId = rootAncestorId(frame, byId);
    if (excluded.has(frameId) || excluded.has(layerId)) continue;
    const subtree = collectSubtree(frame, byId);
    for (const node of subtree) {
      const top = rootAncestorId(node, byId);
      if (excluded.has(top) || excluded.has(node.id.value)) continue;
      await addNodeItems(node, top);
      processedNodes += 1;
      if (processedNodes % 8 === 0) await yieldTask();
    }
  }

  // Width ranges are document-level; overrides can only name these ids.
  const breakpoints = doc.manifest.breakpoints;
  if (breakpoints && breakpoints.length > 0 && items.length > 0) {
    const itemId = "field:document:breakpoints";
    const cloned = structuredClone(breakpoints) as unknown;
    items.push({
      id: itemId,
      kind: "field",
      field: "breakpoints",
      label: "field breakpoints",
      value: cloned,
      provenance: "document",
      authority: "data",
      mandatory: mandatoryIds.has(itemId),
      tokens: estimateValueTokens(cloned),
      digest: await sha256Hex(canonicalJson(cloned)),
    });
  }

  const addTokenItem = async (tokenId: string, name: string, token: unknown): Promise<void> => {
    const itemId = `token:${tokenId}`;
    items.push({
      id: itemId,
      kind: "token",
      label: `token ${name}`,
      token_id: tokenId,
      token,
      provenance: "document",
      authority: "data",
      mandatory: mandatoryIds.has(itemId),
      tokens: estimateValueTokens(token),
      digest: await sha256Hex(canonicalJson(token)),
    });
  };
  const explicitTokenIds = input.selection.tokenIds ?? [];
  for (const tokenId of explicitTokenIds) {
    const token = doc.tokens.find((entry) => entry.id.value === tokenId);
    if (token) await addTokenItem(token.id.value, token.name, structuredClone(token) as unknown);
  }
  // Without a layer there is nothing to bind a token to.
  if (input.selection.relevantTokens && visitedNodes.size > 0) {
    for (const facts of relevantTokenFacts(doc, visitedNodes, excluded)) {
      if (!explicitTokenIds.includes(facts.id)) await addTokenItem(facts.id, facts.name, facts);
    }
  }

  for (const entry of input.external ?? []) {
    const itemId = `external:${entry.id}`;
    items.push({
      id: itemId,
      kind: "external",
      label: entry.label,
      source: entry.source,
      text: entry.text,
      provenance: entry.source,
      authority: "data",
      mandatory: entry.mandatory === true || mandatoryIds.has(itemId),
      tokens: estimateTokensFromText(entry.text),
      digest: await sha256Hex(canonicalJson({ source: entry.source, text: entry.text })),
    });
  }

  const fields = items.filter((item): item is ContextFieldItem => item.kind === "field");
  const texts = items.filter((item): item is ContextTextItem => item.kind === "text");
  const thumbnails = items.filter((item): item is ContextThumbnailItem => item.kind === "thumbnail");
  const tokens = items.filter((item): item is ContextTokenItem => item.kind === "token");
  const external = items.filter((item): item is ContextExternalItem => item.kind === "external");

  const previewBase = {
    schema: "layouthero.context-preview.v1" as const,
    document_id: doc.manifest.document_id.value,
    revision: doc.manifest.revision,
    layers,
    items,
  };
  await yieldTask();
  const context_hash = await computeContextPreviewHash(previewBase);

  return {
    ...previewBase,
    fields,
    thumbnails,
    texts,
    tokens,
    external,
    total_tokens: items.reduce((sum, item) => sum + item.tokens, 0),
    context_hash,
  };
}

export interface ContextConsent {
  schema: "layouthero.context-consent.v1";
  id: string;
  document_id: string;
  revision: number;
  context_hash: string;
  state: "granted" | "revoked";
  granted_by: string;
  granted_at: string;
  revoked_at?: string;
}

let consentCounter = 0;

/** Grant consent bound to the exact context hash of the preview. */
export function grantContextConsent(preview: ContextPreview, actorId: string): ContextConsent {
  consentCounter += 1;
  return {
    schema: "layouthero.context-consent.v1",
    id: `context-consent-${consentCounter}`,
    document_id: preview.document_id,
    revision: preview.revision,
    context_hash: preview.context_hash,
    state: "granted",
    granted_by: actorId,
    granted_at: new Date().toISOString(),
  };
}

/** Revoke consent in place and return it. */
export function revokeContextConsent(consent: ContextConsent): ContextConsent {
  consent.state = "revoked";
  consent.revoked_at = new Date().toISOString();
  return consent;
}

export type ContextConsentErrorCode =
  | "CONSENT_REVOKED"
  | "CONTEXT_HASH_MISMATCH"
  | "CONSENT_HASH_MISMATCH"
  | "CONSENT_INVALID";

export type ContextConsentVerification =
  | { ok: true; context_hash: string }
  | {
      ok: false;
      error: {
        code: ContextConsentErrorCode;
        message: string;
        expected_hash?: string;
        actual_hash?: string;
      };
    };

/**
 * Verify consent against the current preview content. A mismatch between the
 * recomputed context hash and the consented hash invalidates the consent.
 */
export async function verifyContextConsent(
  preview: ContextPreview,
  consent: ContextConsent,
): Promise<ContextConsentVerification> {
  if (consent.state !== "granted") {
    return {
      ok: false,
      error: {
        code: "CONSENT_REVOKED",
        message: "Context consent has been revoked.",
      },
    };
  }
  const recomputed = await computeContextPreviewHash(preview);
  if (recomputed !== consent.context_hash || preview.context_hash !== consent.context_hash) {
    return {
      ok: false,
      error: {
        code: "CONTEXT_HASH_MISMATCH",
        message: "Context hash does not match the consented preview; consent is invalid.",
        expected_hash: consent.context_hash,
        actual_hash: recomputed,
      },
    };
  }
  if (consent.document_id !== preview.document_id || consent.revision !== preview.revision) {
    return {
      ok: false,
      error: {
        code: "CONTEXT_HASH_MISMATCH",
        message: "Consent document or revision does not match the preview.",
        expected_hash: consent.context_hash,
        actual_hash: recomputed,
      },
    };
  }
  return { ok: true, context_hash: recomputed };
}

export interface ContextPreviewRequestPayload {
  schema: "layouthero.context-request.v1";
  context_hash: string;
  document_id: string;
  revision: number;
  fields: Array<{
    id: string;
    node_id?: string;
    field: string;
    value: unknown;
    provenance: ContextProvenanceSource;
    authority: ContextAuthority;
    mandatory: boolean;
  }>;
  texts: Array<{
    id: string;
    node_id?: string;
    text: string;
    provenance: ContextProvenanceSource;
    authority: ContextAuthority;
    mandatory: boolean;
  }>;
  thumbnails: Array<{
    id: string;
    node_id?: string;
    asset_ref: string;
    width: number;
    height: number;
    hash: string;
    media_type: string;
    provenance: ContextProvenanceSource;
    authority: ContextAuthority;
    mandatory: boolean;
  }>;
  tokens: Array<{
    id: string;
    token_id: string;
    token: unknown;
    provenance: ContextProvenanceSource;
    authority: ContextAuthority;
    mandatory: boolean;
  }>;
  external: Array<{
    id: string;
    label: string;
    text: string;
    provenance: ContextProvenanceSource;
    authority: ContextAuthority;
    mandatory: boolean;
  }>;
}

export interface PreparedContextImage {
  id: string;
  media_type: string;
  asset_ref: string;
  width: number;
  height: number;
  hash: string;
}

export interface PreparedContextRequest {
  prompt: string;
  context_payload: ContextPreviewRequestPayload;
  images: PreparedContextImage[];
}

export interface PrepareContextRequestOptions {
  prompt: string;
  actor_id: string;
  project_id: string;
}

export type PrepareContextRequestResult =
  | { ok: true; request: PreparedContextRequest }
  | { ok: false; error: { code: string; message: string } };

/** Build the exact request payload from a preview after verifying consent. */
export async function prepareContextRequest(
  preview: ContextPreview,
  consent: ContextConsent,
  options: PrepareContextRequestOptions,
): Promise<PrepareContextRequestResult> {
  if (!options.prompt || options.prompt.trim().length === 0) {
    return {
      ok: false,
      error: { code: "EMPTY_PROMPT", message: "A prompt is required for the request." },
    };
  }
  if (!options.actor_id || !options.project_id) {
    return {
      ok: false,
      error: { code: "MISSING_CONTEXT", message: "actor_id and project_id are required." },
    };
  }
  const verification = await verifyContextConsent(preview, consent);
  if (!verification.ok) {
    return { ok: false, error: verification.error };
  }

  const payload: ContextPreviewRequestPayload = {
    schema: "layouthero.context-request.v1",
    context_hash: preview.context_hash,
    document_id: preview.document_id,
    revision: preview.revision,
    fields: preview.fields.map((item) => ({
      id: item.id,
      ...(item.node_id !== undefined ? { node_id: item.node_id } : {}),
      field: item.field,
      value: structuredClone(item.value),
      provenance: item.provenance,
      authority: item.authority,
      mandatory: item.mandatory,
    })),
    texts: preview.texts.map((item) => ({
      id: item.id,
      ...(item.node_id !== undefined ? { node_id: item.node_id } : {}),
      text: item.text,
      provenance: item.provenance,
      authority: item.authority,
      mandatory: item.mandatory,
    })),
    thumbnails: preview.thumbnails.map((item) => ({
      id: item.id,
      ...(item.node_id !== undefined ? { node_id: item.node_id } : {}),
      asset_ref: item.asset_ref,
      width: item.width,
      height: item.height,
      hash: item.hash,
      media_type: item.media_type,
      provenance: item.provenance,
      authority: item.authority,
      mandatory: item.mandatory,
    })),
    tokens: preview.tokens.map((item) => ({
      id: item.id,
      token_id: item.token_id,
      token: structuredClone(item.token),
      provenance: item.provenance,
      authority: item.authority,
      mandatory: item.mandatory,
    })),
    external: preview.external.map((item) => ({
      id: item.id,
      label: item.label,
      text: item.text,
      provenance: item.provenance,
      authority: item.authority,
      mandatory: item.mandatory,
    })),
  };

  const images: PreparedContextImage[] = preview.thumbnails.map((item) => ({
    id: item.id,
    media_type: item.media_type,
    asset_ref: item.asset_ref,
    width: item.width,
    height: item.height,
    hash: item.hash,
  }));

  return { ok: true, request: { prompt: options.prompt, context_payload: payload, images } };
}

/** Compare a preview with the captured request payload and images. */
export function comparePreviewToRequest(
  preview: ContextPreview,
  request: PreparedContextRequest,
): { ok: boolean; mismatches: string[] } {
  const mismatches: string[] = [];
  const payload = request.context_payload;
  if (payload.context_hash !== preview.context_hash) {
    mismatches.push("context_hash");
  }
  if (payload.document_id !== preview.document_id) mismatches.push("document_id");
  if (payload.revision !== preview.revision) mismatches.push("revision");
  if (payload.fields.length !== preview.fields.length) mismatches.push("fields.length");
  if (payload.texts.length !== preview.texts.length) mismatches.push("texts.length");
  if (payload.thumbnails.length !== preview.thumbnails.length) mismatches.push("thumbnails.length");
  if (request.images.length !== preview.thumbnails.length) mismatches.push("images.length");
  if (payload.tokens.length !== preview.tokens.length) mismatches.push("tokens.length");

  const fieldCount = Math.min(payload.fields.length, preview.fields.length);
  for (let i = 0; i < fieldCount; i += 1) {
    const a = payload.fields[i]!;
    const b = preview.fields[i]!;
    if (
      a.id !== b.id ||
      a.field !== b.field ||
      canonicalJson(a.value) !== canonicalJson(b.value) ||
      a.provenance !== b.provenance ||
      a.authority !== b.authority
    ) {
      mismatches.push(`field[${i}]`);
    }
  }
  const textCount = Math.min(payload.texts.length, preview.texts.length);
  for (let i = 0; i < textCount; i += 1) {
    const a = payload.texts[i]!;
    const b = preview.texts[i]!;
    if (a.id !== b.id || a.text !== b.text) mismatches.push(`text[${i}]`);
  }
  const tokenCount = Math.min(payload.tokens.length, preview.tokens.length);
  for (let i = 0; i < tokenCount; i += 1) {
    const a = payload.tokens[i]!;
    const b = preview.tokens[i]!;
    if (a.id !== b.id || canonicalJson(a.token) !== canonicalJson(b.token)) mismatches.push(`token[${i}]`);
  }
  const thumbCount = Math.min(payload.thumbnails.length, preview.thumbnails.length);
  for (let i = 0; i < thumbCount; i += 1) {
    const a = payload.thumbnails[i]!;
    const b = preview.thumbnails[i]!;
    if (
      a.id !== b.id ||
      a.asset_ref !== b.asset_ref ||
      a.hash !== b.hash ||
      a.width !== b.width ||
      a.height !== b.height
    ) {
      mismatches.push(`thumbnail[${i}]`);
    }
    const image = request.images[i];
    if (
      !image ||
      image.id !== b.id ||
      image.asset_ref !== b.asset_ref ||
      image.hash !== b.hash ||
      image.width !== b.width ||
      image.height !== b.height ||
      image.media_type !== b.media_type
    ) {
      mismatches.push(`image[${i}]`);
    }
  }
  return { ok: mismatches.length === 0, mismatches };
}
