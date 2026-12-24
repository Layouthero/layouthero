import {
  contrastRatio,
  createId,
  parseTypedTokenValue,
  effectiveArtworkTheme,
  resolveNodeLayout,
  resolveNodePaint,
  resolveNodeRadius,
  resolveNodeTypography,
  resolveToken,
  styleFace,
  textLineHeightError,
  tokenUsage,
  wouldCreateAliasCycle,
  type ArtworkTheme,
  type ColorValue,
  type Document,
  type Id,
  type Node,
  type NodePatch,
  type Operation,
  type Token,
  type TokenBindingProperty,
  type TokenKind,
  type TokenModes,
  type TokenPatch,
  type TokenTier,
} from "@layouthero/core";
import { DEFAULT_CORNERS, cloneSurface } from "./surfaceEdit.ts";
import type { CanvasBatch } from "./types.ts";
import { translateNow } from "../i18n/index.ts";

export type TokenCommandResult =
  | { ok: true; batch: CanvasBatch; tokenId?: string }
  | { ok: false; message: string };

function batch(document: Document, operations: Operation[]): CanvasBatch {
  return { expected_revision: document.manifest.revision, operations };
}

function validateTokenInputs(
  tokens: readonly Token[],
  tokenId: Id,
  name: string,
  kind: TokenKind["kind"],
  value: unknown,
  alias: Id | null,
  modes?: TokenModes | null,
): string | null {
  if (name.trim().length === 0) {
    return translateNow("cmd.token.nazwaTokenuNieMozeByc");
  }
  if (alias) {
    const target = tokens.find((t) => t.id.value === alias.value);
    if (!target) {
      return translateNow("cmd.token.nieznanyTokenDocelowyAliasu", { alias: alias.value });
    }
    if (target.kind.kind !== kind) {
      return translateNow("cmd.token.aliasWymagaTokenuTypuA", { kind, kind2: target.kind.kind });
    }
    if (wouldCreateAliasCycle(tokens, tokenId, alias)) {
      return translateNow("cmd.token.aliasDoUtworzylbyCyklZaleznosci", { name: target.name });
    }
  } else {
    // A token may carry values only per mode (`value: null` + modes); the mode entries are checked below
    // and the core validator rejects a token that has neither.
    const modeOnly =
      (value === null || value === undefined) &&
      Boolean(modes && (modes.light != null || modes.dark != null));
    if (!modeOnly) {
      const valRes = parseTypedTokenValue(kind, value);
      if (!valRes.ok) {
        return valRes.error;
      }
    }
  }

  if (modes) {
    for (const theme of ["light", "dark"] as const) {
      const entry = modes[theme];
      if (entry === undefined || entry === null) continue;
      if (
        typeof entry === "object" &&
        !Array.isArray(entry) &&
        entry !== null &&
        "alias" in entry &&
        typeof (entry as { alias?: unknown }).alias === "string"
      ) {
        const targetId = (entry as { alias: string }).alias;
        const target = tokens.find((t) => t.id.value === targetId);
        if (!target) {
          return translateNow("cmd.token.nieznanyAliasTrybu", { theme, targetId });
        }
        if (target.kind.kind !== kind) {
          return translateNow("cmd.token.aliasTrybuWymagaTypu", { theme, kind });
        }
        if (wouldCreateAliasCycle(tokens, tokenId, { value: targetId })) {
          return translateNow("cmd.token.aliasTrybuUtworzylbyCyklZaleznosci", { theme });
        }
      } else {
        const modeRes = parseTypedTokenValue(kind, entry);
        if (!modeRes.ok) {
          return translateNow("cmd.token.trybNieprawidlowaWartosc", { theme });
        }
      }
    }
  }
  return null;
}

export function createTokenCommand(input: {
  document: Document;
  id?: string;
  name: string;
  kind: TokenKind["kind"];
  value: unknown;
  alias?: Id | null;
  modes?: TokenModes | null;
  tier?: TokenTier | null;
}): TokenCommandResult {
  const tokenId: Id = input.id ? { value: input.id } : createId();
  if (input.document.tokens.some((t) => t.id.value === tokenId.value)) {
    return { ok: false, message: translateNow("cmd.token.tokenOIdJuzIstnieje", { tokenId: tokenId.value }) };
  }
  const alias = input.alias ?? null;
  const err = validateTokenInputs(
    input.document.tokens,
    tokenId,
    input.name,
    input.kind,
    input.value,
    alias,
    input.modes,
  );
  if (err) return { ok: false, message: err };

  const token: Token = {
    id: tokenId,
    name: input.name.trim(),
    kind: { kind: input.kind },
    value: input.value,
    alias,
    ...(input.modes && (input.modes.light !== undefined || input.modes.dark !== undefined)
      ? { modes: input.modes }
      : {}),
    ...(input.tier ? { tier: input.tier } : {}),
  };

  return {
    ok: true,
    tokenId: tokenId.value,
    batch: batch(input.document, [{ kind: "CreateToken", token }]),
  };
}

export function updateTokenCommand(input: {
  document: Document;
  id: string;
  patch: TokenPatch;
}): TokenCommandResult {
  const existing = input.document.tokens.find((t) => t.id.value === input.id);
  if (!existing) {
    return { ok: false, message: translateNow("cmd.token.nieZnalezionoTokenu", { id: input.id }) };
  }
  const nextName = input.patch.name ?? existing.name;
  const nextValue = input.patch.value !== undefined ? input.patch.value : existing.value;
  const nextAlias = input.patch.alias !== undefined ? input.patch.alias : existing.alias;
  const nextModes =
    input.patch.modes !== undefined ? input.patch.modes : (existing.modes ?? null);

  const err = validateTokenInputs(
    input.document.tokens,
    existing.id,
    nextName,
    existing.kind.kind,
    nextValue,
    nextAlias,
    nextModes,
  );
  if (err) return { ok: false, message: err };

  return {
    ok: true,
    tokenId: existing.id.value,
    batch: batch(input.document, [
      {
        kind: "UpdateToken",
        id: existing.id,
        patch: {
          ...input.patch,
          ...(input.patch.name !== undefined ? { name: input.patch.name.trim() } : {}),
        },
      },
    ]),
  };
}

/**
 * What a layer needs to look the same without the token of `property`: the value the token has now becomes its own.
 * Null when there is nothing to keep. An instance has its values from the component.
 */
function keptLook(document: Document, node: Node, property: TokenBindingProperty): NodePatch | null {
  const token = node.token_bindings?.[property];
  if (!token || node.kind === "instance") return null;
  const theme = effectiveArtworkTheme(document);
  const bound: Node = { ...node, overrides: {}, token_bindings: { [property]: token } };
  switch (property) {
    case "fill":
      return { paint: resolveNodePaint(document, bound, theme) };
    case "gap":
    case "padding":
      // Both at once: one token can give the gap and the padding.
      return node.layout.kind === "none" ? null : { layout: resolveNodeLayout(document, { ...node, overrides: {} }, theme) };
    case "radius": {
      const radius = resolveNodeRadius(document, bound, theme);
      if (radius === null) return null;
      const surface = cloneSurface(node.surface);
      return { surface: { ...surface, corners: { ...(surface.corners ?? DEFAULT_CORNERS), radii: [radius, radius, radius, radius] } } };
    }
    case "typography": {
      const style = resolveNodeTypography(document, bound, theme);
      if (!style || !node.text) return null;
      const line = textLineHeightError(style.line_height) === null ? { line_height: style.line_height } : {};
      const spacing = style.letter_spacing !== undefined ? { letter_spacing: style.letter_spacing } : {};
      return { text: { ...node.text, font_size: style.font_size, ...line, ...spacing, font_id: styleFace(style, document.fonts)?.id ?? node.text.font_id } };
    }
    default:
      return null;
  }
}

export function deleteTokenCommand(input: {
  document: Document;
  id: string;
  detach?: boolean;
}): TokenCommandResult {
  const existing = input.document.tokens.find((t) => t.id.value === input.id);
  if (!existing) {
    return { ok: false, message: translateNow("cmd.token.nieZnalezionoTokenu", { id: input.id }) };
  }
  const usage = tokenUsage(input.document, existing.id);
  const holders = [...input.document.manifest.pages, ...input.document.components];
  const nodeOf = (id: Id) => holders.flatMap((holder) => holder.nodes).find((item) => item.id.value === id.value);
  const totalRefs = usage.aliased_by.length + usage.node_bindings.length;
  if (totalRefs > 0 && !input.detach) {
    // The first places by name, so that a person can go there: the baseline grid of a frame is easy to miss.
    const places = usage.node_bindings.slice(0, 3).map((ref) => `${nodeOf(ref.node_id)?.name ?? ref.node_id.value}${ref.baseline_grid ? ` – ${translateNow("inspector.baselineGroup")}` : ""}`);
    const nodeBindings = [usage.node_bindings.length, places.join(", ") + (usage.node_bindings.length > places.length ? "…" : "")].filter(Boolean).join(": ");
    return {
      ok: false,
      message: translateNow("cmd.token.tokenJestUzywanyPowiazanWarstw", { name: existing.name, nodeBindings, aliasedBy: usage.aliased_by.length }),
    };
  }

  const operations: Operation[] = [];
  if (input.detach) {
    for (const ref of usage.node_bindings) {
      const node = nodeOf(ref.node_id);
      const grid = ref.baseline_grid && node?.baseline_grid;
      // The lines stay where they are: the token only says for which text they were measured.
      const patch = grid ? { baseline_grid: { ...grid, typography_token_id: null } } : node && keptLook(input.document, node, ref.property);
      if (patch) {
        operations.push(
          ref.component_id
            ? { kind: "UpdateComponent", id: ref.component_id, patch: { node_patches: [{ id: ref.node_id, patch }] } }
            : { kind: "UpdateNode", id: ref.node_id, patch },
        );
      }
      if (!grid) {
        operations.push({
          kind: "BindToken",
          node_id: ref.node_id,
          property: ref.property,
          token_id: null,
        });
      }
    }
    for (const aliaserId of usage.aliased_by) {
      const aliaser = input.document.tokens.find((t) => t.id.value === aliaserId.value);
      if (!aliaser) continue;
      const resolved = resolveToken(input.document.tokens, aliaser.id, "light");
      const fallbackVal = resolved.ok ? resolved.value.typed.value : aliaser.value;
      operations.push({
        kind: "UpdateToken",
        id: aliaser.id,
        patch: {
          alias: null,
          value: fallbackVal,
        },
      });
    }
  }
  operations.push({ kind: "DeleteToken", id: existing.id });
  return {
    ok: true,
    tokenId: existing.id.value,
    batch: batch(input.document, operations),
  };
}

export function setArtworkThemeCommand(input: {
  document: Document;
  theme: ArtworkTheme;
}): TokenCommandResult {
  return {
    ok: true,
    batch: batch(input.document, [{ kind: "SetArtworkTheme", theme: input.theme }]),
  };
}

export function bindNodeTokenCommand(input: {
  document: Document;
  pageId: string;
  nodeId: string;
  property: TokenBindingProperty;
  tokenId: string | null;
  overrideKey?: string | null;
}): TokenCommandResult {
  const page = input.document.manifest.pages.find((p) => p.id.value === input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.token.stronaNieNalezyDoDokumentu", { pageId: input.pageId }) };
  }
  const node = page.nodes.find((n) => n.id.value === input.nodeId);
  if (!node) {
    return { ok: false, message: translateNow("cmd.token.warstwaNieIstniejeNaTej", { nodeId: input.nodeId }) };
  }
  const kept = input.tokenId === null && !input.overrideKey ? keptLook(input.document, node, input.property) : null;
  return {
    ok: true,
    batch: batch(input.document, [
      ...(kept ? [{ kind: "UpdateNode" as const, id: node.id, patch: kept }] : []),
      {
        kind: "BindToken",
        node_id: { value: input.nodeId },
        property: input.property,
        token_id: input.tokenId ? { value: input.tokenId } : null,
        ...(input.overrideKey ? { override_key: input.overrideKey } : {}),
      },
    ]),
  };
}

export function evaluateColorContrast(
  fg: ColorValue,
  bg: ColorValue,
): { ratio: number; level: "AAA" | "AA" | "AA Large" | "Low" } {
  const ratio = contrastRatio(fg, bg);
  const level = ratio >= 7 ? "AAA" : ratio >= 4.5 ? "AA" : ratio >= 3 ? "AA Large" : "Low";
  return { ratio, level };
}
