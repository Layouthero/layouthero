// ED19 — moving sections between documents.
// Flow: copy used assets and section subtree with deterministic ids, write and
// confirm the durable target copy, then delete the section from the source with
// validated commands. A failed or interrupted target write leaves the source
// untouched, and a retry with the same move id never duplicates the target copy.
import {
  DocumentStore,
  instanceValueUses,
  planClipboardPaste,
  serializeClipboard,
  type AssetEntry,
  type Document,
  type Id,
  type Operation,
  type Page,
  type PageSection,
  snapshotView,
} from "@layouthero/core";
import type { IndexedDbCheckpointRepository } from "./indexedDbRepository.ts";
import type { LoadedAsset } from "./types.ts";

export interface MoveSectionInput {
  repository: IndexedDbCheckpointRepository;
  sourceProjectId: string;
  sourcePageId: string;
  sectionId: string;
  targetProjectId: string;
  targetPageId: string;
  /** Stable move identifier. Derived from source document/page/section when omitted. */
  moveId?: string;
}

export interface MoveSectionSuccess {
  ok: true;
  moveId: string;
  targetSectionId: string;
  targetProjectId: string;
  targetPageId: string;
  targetRevision: number;
  targetDocumentRevision: number;
  sourceProjectId: string;
  sourcePageId: string;
  sourceRevision: number;
  sourceDocumentRevision: number;
  copiedAssetHashes: string[];
  /** True when a previous attempt had already committed the target copy. */
  reusedTargetCopy: boolean;
  /** True when a previous attempt had already committed the source deletion. */
  sourceAlreadyDeleted: boolean;
}

export type MoveSectionFailureStage =
  | "validation"
  | "source-read"
  | "target-read"
  | "target-assets"
  | "target-fonts"
  | "target-write"
  | "target-verify"
  | "source-write"
  | "source-verify";

export interface MoveSectionFailure {
  ok: false;
  stage: MoveSectionFailureStage;
  message: string;
  /** Of `target-fonts`: the families the target project cannot take. */
  fonts?: string[];
  /** True when the source document was not changed by this call. */
  originalPreserved: boolean;
  /** True when the target copy is confirmed durable. */
  targetCopyConfirmed: boolean;
}

export type MoveSectionResult = MoveSectionSuccess | MoveSectionFailure;

export function moveSectionIdFor(
  sourceProjectId: string,
  sourcePageId: string,
  sectionId: string,
): string {
  return `mv-${simpleHash(`${sourceProjectId}|${sourcePageId}|${sectionId}`)}`;
}

function simpleHash(value: string): string {
  // FNV-1a 64-bit rendered as 16 hex chars. Stable across sessions and platforms.
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= BigInt(value.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

function targetSectionIdFor(moveId: string): string {
  return `${moveId}-sec`;
}

function collectPageNodeIds(page: Page): Set<string> {
  return new Set(page.nodes.map((node) => node.id.value));
}

function collectSubtreeIds(page: Page, rootId: string): string[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string): void => {
    if (seen.has(id)) return;
    const node = byId.get(id);
    if (!node) return;
    seen.add(id);
    out.push(id);
    for (const child of node.children) walk(child.value);
  };
  walk(rootId);
  return out;
}

function topLevelFrameIds(page: Page, frameIds: readonly Id[]): Id[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const frameSet = new Set(frameIds.map((id) => id.value));
  const result: Id[] = [];
  for (const frameId of frameIds) {
    let ancestor = byId.get(frameId.value)?.parent_id?.value ?? null;
    let nested = false;
    const seen = new Set<string>();
    while (ancestor && !seen.has(ancestor)) {
      seen.add(ancestor);
      if (frameSet.has(ancestor)) {
        nested = true;
        break;
      }
      ancestor = byId.get(ancestor)?.parent_id?.value ?? null;
    }
    if (!nested) result.push(frameId);
  }
  return result;
}

function findSection(page: Page | undefined, sectionId: string): PageSection | undefined {
  return page?.sections?.find((section) => section.id.value === sectionId);
}

function uniqueSectionName(page: Page, base: string): string {
  const used = new Set((page.sections ?? []).map((section) => section.name));
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base} (${index})`)) index += 1;
  return `${base} (${index})`;
}

function assetEntryToDraft(asset: LoadedAsset) {
  return {
    bytes: asset.bytes,
    sha256: asset.sha256,
    mimeType: asset.mimeType,
    width: asset.width,
    height: asset.height,
    license: asset.license,
    source: asset.source,
  };
}

async function loadAssetMap(
  repository: IndexedDbCheckpointRepository,
  projectId: string,
): Promise<{ ok: true; assets: LoadedAsset[]; manifest: Record<string, AssetEntry> } | { ok: false; message: string }> {
  const listed = await repository.listProjectAssets(projectId);
  if (!listed.ok) {
    return { ok: false, message: listed.error.message };
  }
  const manifest: Record<string, AssetEntry> = {};
  for (const asset of listed.value.assets) {
    manifest[asset.sha256] = {
      sha256: asset.sha256,
      mime_type: asset.mimeType,
      byte_size: asset.byteSize,
      dimensions: { width: asset.width ?? 0, height: asset.height ?? 0 },
      ...(asset.license != null ? { license: asset.license } : {}),
      ...(asset.source != null ? { source: asset.source } : {}),
    };
  }
  return { ok: true, assets: listed.value.assets, manifest };
}

function verifyTargetCopy(input: {
  document: Document;
  pageId: string;
  sectionId: string;
  sourcePage: Page;
  sourceSection: PageSection;
  sourceAssets: Readonly<Record<string, AssetEntry>>;
  targetAssetHashes: ReadonlySet<string>;
  expectedFrameIds?: readonly Id[];
}): string | null {
  const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  if (!page) return `Target page ${input.pageId} was not found.`;
  const section = findSection(page, input.sectionId);
  if (!section) return `Section ${input.sectionId} is missing when the target is read back.`;
  if (section.frame_ids.length !== input.sourceSection.frame_ids.length) {
    return "The section in the target has another number of frames than the source.";
  }
  if (input.expectedFrameIds) {
    const expected = new Set(input.expectedFrameIds.map((id) => id.value));
    const actual = new Set(section.frame_ids.map((id) => id.value));
    if (expected.size !== actual.size || [...expected].some((id) => !actual.has(id))) {
      return "The section frames in the target do not match the planned ID mapping.";
    }
  }
  const pageNodeIds = collectPageNodeIds(page);
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const targetNodeNames: string[] = [];
  const targetAssetRefs = new Set<string>();
  for (const frameId of section.frame_ids) {
    if (!pageNodeIds.has(frameId.value)) {
      return `Frame ${frameId.value} is missing on the target page.`;
    }
    const frame = byId.get(frameId.value);
    if (!frame || frame.kind !== "frame") {
      return `Node ${frameId.value} in the target is not a frame.`;
    }
    for (const nodeId of collectSubtreeIds(page, frameId.value)) {
      const node = byId.get(nodeId);
      if (!node) continue;
      targetNodeNames.push(node.name);
      if (node.asset_ref) targetAssetRefs.add(node.asset_ref);
      for (const hash of instanceValueUses(node.overrides).assets) targetAssetRefs.add(hash);
    }
  }
  const sourceById = new Map(input.sourcePage.nodes.map((node) => [node.id.value, node]));
  const sourceNodeNames: string[] = [];
  const sourceAssetRefs = new Set<string>();
  for (const frameId of input.sourceSection.frame_ids) {
    for (const nodeId of collectSubtreeIds(input.sourcePage, frameId.value)) {
      const node = sourceById.get(nodeId);
      if (!node) continue;
      sourceNodeNames.push(node.name);
      if (node.asset_ref) sourceAssetRefs.add(node.asset_ref);
      for (const hash of instanceValueUses(node.overrides).assets) sourceAssetRefs.add(hash);
    }
  }
  if (sourceNodeNames.length !== targetNodeNames.length) {
    return "The copy in the target has another number of layers than the source section.";
  }
  for (const hash of sourceAssetRefs) {
    if (!targetAssetRefs.has(hash)) {
      return `The copy in the target does not refer to asset ${hash.slice(0, 8)}.`;
    }
    if (!input.targetAssetHashes.has(hash)) {
      return `The file of asset ${hash.slice(0, 8)} is missing in the target project.`;
    }
    if (!input.sourceAssets[hash]) {
      return `The manifest of asset ${hash.slice(0, 8)} is missing in the source.`;
    }
  }
  return null;
}

function verifyExistingTargetCopy(input: {
  document: Document;
  pageId: string;
  sectionId: string;
  targetAssetHashes: ReadonlySet<string>;
}): { ok: true; assetHashes: string[] } | { ok: false; message: string } {
  const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  if (!page) return { ok: false, message: `Target page ${input.pageId} was not found.` };
  const section = findSection(page, input.sectionId);
  if (!section) return { ok: false, message: `Section ${input.sectionId} is missing in the target.` };
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const assetHashes = new Set<string>();
  for (const frameId of section.frame_ids) {
    const frame = byId.get(frameId.value);
    if (!frame || frame.kind !== "frame") {
      return { ok: false, message: `Frame ${frameId.value} is missing in the target.` };
    }
    for (const nodeId of collectSubtreeIds(page, frameId.value)) {
      const node = byId.get(nodeId);
      if (!node) continue;
      if (node.asset_ref) {
        if (!input.targetAssetHashes.has(node.asset_ref)) {
          return { ok: false, message: `The file of asset ${node.asset_ref.slice(0, 8)} is missing in the target.` };
        }
        assetHashes.add(node.asset_ref);
      }
      for (const hash of instanceValueUses(node.overrides).assets) {
        if (!input.targetAssetHashes.has(hash)) {
          return { ok: false, message: `The file of asset ${hash.slice(0, 8)} is missing in the target.` };
        }
        assetHashes.add(hash);
      }
    }
  }
  return { ok: true, assetHashes: [...assetHashes].sort() };
}

export async function moveSectionBetweenDocuments(
  input: MoveSectionInput,
): Promise<MoveSectionResult> {
  const { repository } = input;
  if (input.sourceProjectId === input.targetProjectId) {
    return {
      ok: false,
      stage: "validation",
      message: "The source and target projects must differ.",
      originalPreserved: true,
      targetCopyConfirmed: false,
    };
  }

  const sourceOpened = await repository.open(input.sourceProjectId);
  if (!sourceOpened.ok) {
    return {
      ok: false,
      stage: "source-read",
      message: `Could not read the source project: ${sourceOpened.error.message}`,
      originalPreserved: true,
      targetCopyConfirmed: false,
    };
  }
  const sourceDocument = sourceOpened.value.document;
  const sourceProjectId = sourceDocument.manifest.project_id.value;
  const sourcePage = sourceDocument.manifest.pages.find(
    (page) => page.id.value === input.sourcePageId,
  );
  if (!sourcePage) {
    return {
      ok: false,
      stage: "validation",
      message: `Source page ${input.sourcePageId} was not found.`,
      originalPreserved: true,
      targetCopyConfirmed: false,
    };
  }
  const sourceSection = findSection(sourcePage, input.sectionId);
  const moveId =
    input.moveId ?? moveSectionIdFor(sourceProjectId, input.sourcePageId, input.sectionId);
  const targetSectionId = targetSectionIdFor(moveId);

  const targetOpened = await repository.open(input.targetProjectId);
  if (!targetOpened.ok) {
    return {
      ok: false,
      stage: "target-read",
      message: `Could not read the target project: ${targetOpened.error.message}`,
      originalPreserved: true,
      targetCopyConfirmed: false,
    };
  }
  let targetDocument = targetOpened.value.document;
  let targetRevision = targetOpened.value.revision;
  const targetPage = targetDocument.manifest.pages.find(
    (page) => page.id.value === input.targetPageId,
  );
  if (!targetPage) {
    return {
      ok: false,
      stage: "validation",
      message: `Target page ${input.targetPageId} was not found.`,
      originalPreserved: true,
      targetCopyConfirmed: false,
    };
  }

  const sourceAssets = await loadAssetMap(repository, input.sourceProjectId);
  if (!sourceAssets.ok) {
    return {
      ok: false,
      stage: "target-assets",
      message: `Could not read the assets of the source: ${sourceAssets.message}`,
      originalPreserved: true,
      targetCopyConfirmed: false,
    };
  }
  const targetAssets = await loadAssetMap(repository, input.targetProjectId);
  if (!targetAssets.ok) {
    return {
      ok: false,
      stage: "target-assets",
      message: `Could not read the assets of the target: ${targetAssets.message}`,
      originalPreserved: true,
      targetCopyConfirmed: false,
    };
  }
  const targetAssetHashMap = new Set(targetAssets.assets.map((asset) => asset.sha256));
  const sourceAssetByHash = new Map(sourceAssets.assets.map((asset) => [asset.sha256, asset]));

  const existingTargetSection = findSection(targetPage, targetSectionId);
  let reusedTargetCopy = false;
  let copiedAssetHashes: string[] = [];
  let sourceAlreadyDeleted = false;
  let targetDocumentRevision = targetDocument.manifest.revision;

  if (existingTargetSection || !sourceSection) {
    // Either a previous attempt already wrote the target copy, or the source
    // deletion was already committed. Verify both sides before reporting success.
    if (!sourceSection) {
      if (existingTargetSection) {
        const targetCheck = verifyExistingTargetCopy({
          document: targetDocument,
          pageId: input.targetPageId,
          sectionId: targetSectionId,
          targetAssetHashes: targetAssetHashMap,
        });
        if (targetCheck.ok) {
          return {
            ok: true,
            moveId,
            targetSectionId,
            targetProjectId: input.targetProjectId,
            targetPageId: input.targetPageId,
            targetRevision,
            targetDocumentRevision: targetDocument.manifest.revision,
            sourceProjectId: input.sourceProjectId,
            sourcePageId: input.sourcePageId,
            sourceRevision: sourceOpened.value.revision,
            sourceDocumentRevision: sourceDocument.manifest.revision,
            copiedAssetHashes: targetCheck.assetHashes,
            reusedTargetCopy: true,
            sourceAlreadyDeleted: true,
          };
        }
      }
      return {
        ok: false,
        stage: "validation",
        message: `Section ${input.sectionId} was not found in the source.`,
        originalPreserved: false,
        targetCopyConfirmed: Boolean(existingTargetSection),
      };
    }
    if (!existingTargetSection) {
      return {
        ok: false,
        stage: "validation",
        message: `The copy ID ${targetSectionId} is already taken in the target project.`,
        originalPreserved: true,
        targetCopyConfirmed: false,
      };
    }
    reusedTargetCopy = true;
    // Confirm assets and structure of the previously written copy.
    const usedHashes = new Set<string>();
    for (const frameId of existingTargetSection.frame_ids) {
      for (const nodeId of collectSubtreeIds(targetPage, frameId.value)) {
        const node = targetPage.nodes.find((item) => item.id.value === nodeId);
        if (node?.asset_ref) usedHashes.add(node.asset_ref);
        for (const hash of instanceValueUses(node?.overrides ?? {}).assets) usedHashes.add(hash);
      }
    }
    for (const frameId of sourceSection.frame_ids) {
      for (const nodeId of collectSubtreeIds(sourcePage, frameId.value)) {
        const node = sourcePage.nodes.find((item) => item.id.value === nodeId);
        if (node?.asset_ref) usedHashes.add(node.asset_ref);
        for (const hash of instanceValueUses(node?.overrides ?? {}).assets) usedHashes.add(hash);
      }
    }
    for (const hash of usedHashes) {
      if (!targetAssetHashMap.has(hash)) {
        return {
          ok: false,
          stage: "target-assets",
          message: `The file of asset ${hash.slice(0, 8)} is missing in the target project.`,
          originalPreserved: true,
          targetCopyConfirmed: false,
        };
      }
    }
    const verified = verifyTargetCopy({
      document: targetDocument,
      pageId: input.targetPageId,
      sectionId: targetSectionId,
      sourcePage,
      sourceSection,
      sourceAssets: sourceAssets.manifest,
      targetAssetHashes: targetAssetHashMap,
    });
    if (verified) {
      return {
        ok: false,
        stage: "target-verify",
        message: verified,
        originalPreserved: true,
        targetCopyConfirmed: false,
      };
    }
    copiedAssetHashes = [...usedHashes].sort();
  } else {
    // Fresh copy: deterministic node ids keep a retried attempt identical.
    for (const page of targetDocument.manifest.pages) {
      const collision = page.nodes.find((node) => node.id.value.startsWith(`${moveId}-`));
      if (collision) {
        return {
          ok: false,
          stage: "validation",
          message: `ID ${collision.id.value} is already taken in the target project.`,
          originalPreserved: true,
          targetCopyConfirmed: false,
        };
      }
    }
    const frames = sourcePage.nodes.filter((node) =>
      sourceSection.frame_ids.some((id) => id.value === node.id.value),
    );
    const ops: Operation[] = [];
    let expectedFrameIds: Id[] = [];
    let payloadAssetHashes: string[] = [];
    if (frames.length > 0) {
      let payload;
      try {
        payload = serializeClipboard(sourceDocument, sourcePage.id, sourceSection.frame_ids, {
          assets: sourceAssets.manifest,
        });
      } catch (cause) {
        return {
          ok: false,
          stage: "validation",
          message: cause instanceof Error ? cause.message : "Could not prepare the copy of the section.",
          originalPreserved: true,
          targetCopyConfirmed: false,
        };
      }
      payloadAssetHashes = Object.keys(payload.assets).sort();
      const reserved = new Set<string>();
      for (const page of targetDocument.manifest.pages) {
        for (const node of page.nodes) reserved.add(node.id.value);
      }
      for (const token of targetDocument.tokens) reserved.add(token.id.value);
      for (const component of targetDocument.components) {
        reserved.add(component.id.value);
        for (const node of component.nodes) reserved.add(node.id.value);
      }
      let counter = 0;
      const factory = () => {
        const value = `${moveId}-n${counter}`;
        counter += 1;
        return { value };
      };
      const plan = planClipboardPaste({
        document: targetDocument,
        pageId: targetPage.id,
        payload,
        idFactory: factory,
        targetAssetHashes: [...targetAssetHashMap],
        targetFontBytes: (targetDocument.fonts ?? []).reduce(
          (total, font) => total + (targetAssets.assets.find((asset) => asset.sha256 === font.sha256)?.byteSize ?? 0),
          0,
        ),
      });
      if (!plan.ok) {
        return {
          ok: false,
          stage: "validation",
          message: plan.message,
          originalPreserved: true,
          targetCopyConfirmed: false,
        };
      }
      // A move takes the section away from the source, so it does not go on without a font the source has.
      const lost = plan.missing_fonts.filter((family) => payload.fonts?.some((font) => font.family === family));
      if (lost.length > 0) {
        return {
          ok: false,
          stage: "target-fonts",
          message: `The target project cannot take these fonts: ${lost.join(", ")}.`,
          fonts: lost,
          originalPreserved: true,
          targetCopyConfirmed: false,
        };
      }
      for (const frameId of sourceSection.frame_ids) {
        const mapped = plan.id_map[frameId.value];
        if (!mapped) {
          return {
            ok: false,
            stage: "validation",
            message: `The paste plan has no mapping for frame ${frameId.value}.`,
            originalPreserved: true,
            targetCopyConfirmed: false,
          };
        }
        expectedFrameIds.push({ value: mapped });
      }
      ops.push(...plan.operations);
    }

    // Save only assets used by the moved section and missing in the target.
    const newAssets: string[] = [];
    for (const hash of payloadAssetHashes) {
      if (targetAssetHashMap.has(hash)) continue;
      const asset = sourceAssetByHash.get(hash);
      if (!asset) {
        return {
          ok: false,
          stage: "target-assets",
          message: `The content of asset ${hash.slice(0, 8)} is missing in the source.`,
          originalPreserved: true,
          targetCopyConfirmed: false,
        };
      }
      const saved = await repository.putProjectAsset({
        projectId: input.targetProjectId,
        draft: assetEntryToDraft(asset),
        expectedRevision: targetRevision,
      });
      if (!saved.ok) {
        return {
          ok: false,
          stage: "target-assets",
          message: `Could not save an asset in the target: ${saved.error.message}`,
          originalPreserved: true,
          targetCopyConfirmed: false,
        };
      }
      targetAssetHashMap.add(hash);
      newAssets.push(hash);
    }
    copiedAssetHashes = newAssets.sort();

    const sectionName = uniqueSectionName(targetPage, sourceSection.name);
    ops.push({
      kind: "CreateSection",
      page_id: targetPage.id,
      id: { value: targetSectionId },
      name: sectionName,
      frame_ids: expectedFrameIds,
    });

    const targetStore = new DocumentStore({
      document: targetDocument,
      ...(targetOpened.value.history ? { history: targetOpened.value.history } : {}),
    });
    const applied = targetStore.applyBatch({
      expected_revision: targetStore.getRevision(),
      idempotency_key: `${moveId}:target`,
      operations: ops,
    });
    if (!applied.ok) {
      return {
        ok: false,
        stage: "target-write",
        message: applied.error.message,
        originalPreserved: true,
        targetCopyConfirmed: false,
      };
    }
    const committed = await repository.commit({
      projectId: input.targetProjectId,
      expectedRevision: targetRevision,
      document: snapshotView(targetStore.getSnapshot()),
      history: targetStore.exportHistory(),
      namedPoints: targetOpened.value.namedPoints,
    });
    if (!committed.ok) {
      return {
        ok: false,
        stage: "target-write",
        message: `Could not store the target: ${committed.error.message}`,
        originalPreserved: true,
        targetCopyConfirmed: false,
      };
    }

    // Confirm the durable read before deleting anything from the source.
    const confirmed = await repository.open(input.targetProjectId);
    if (!confirmed.ok) {
      return {
        ok: false,
        stage: "target-verify",
        message: `Could not read the target back: ${confirmed.error.message}`,
        originalPreserved: true,
        targetCopyConfirmed: false,
      };
    }
    const confirmedAssets = await repository.listProjectAssets(input.targetProjectId);
    if (!confirmedAssets.ok) {
      return {
        ok: false,
        stage: "target-verify",
        message: `Could not confirm the assets of the target: ${confirmedAssets.error.message}`,
        originalPreserved: true,
        targetCopyConfirmed: false,
      };
    }
    const confirmedAssetHashes = new Set(confirmedAssets.value.assets.map((asset) => asset.sha256));
    const verifyError = verifyTargetCopy({
      document: confirmed.value.document,
      pageId: input.targetPageId,
      sectionId: targetSectionId,
      sourcePage,
      sourceSection,
      sourceAssets: sourceAssets.manifest,
      targetAssetHashes: confirmedAssetHashes,
      expectedFrameIds,
    });
    if (verifyError) {
      return {
        ok: false,
        stage: "target-verify",
        message: verifyError,
        originalPreserved: true,
        targetCopyConfirmed: false,
      };
    }
    targetDocument = confirmed.value.document;
    targetRevision = confirmed.value.revision;
    targetDocumentRevision = confirmed.value.document.manifest.revision;
    // Keep targetDocumentRevision for the success result below.
  }

  // Source deletion: re-read the source so edits made in the meantime are kept.
  const sourceFresh = await repository.open(input.sourceProjectId);
  if (!sourceFresh.ok) {
    return {
      ok: false,
      stage: "source-write",
      message: `Could not read the source again: ${sourceFresh.error.message}`,
      originalPreserved: true,
      targetCopyConfirmed: true,
    };
  }
  const freshSourceDocument = sourceFresh.value.document;
  const freshSourcePage = freshSourceDocument.manifest.pages.find(
    (page) => page.id.value === input.sourcePageId,
  );
  if (!freshSourcePage) {
    return {
      ok: false,
      stage: "source-write",
      message: `Source page ${input.sourcePageId} was not found.`,
      originalPreserved: true,
      targetCopyConfirmed: true,
    };
  }
  const freshSection = findSection(freshSourcePage, input.sectionId);
  const freshFrameIds = sourceSection.frame_ids.filter((id) =>
    freshSourcePage.nodes.some((node) => node.id.value === id.value),
  );
  const sourceFrameStillPresent = freshFrameIds.length > 0;

  if (!freshSection && !sourceFrameStillPresent) {
    sourceAlreadyDeleted = true;
  } else if (!freshSection && sourceFrameStillPresent) {
    return {
      ok: false,
      stage: "source-write",
      message: "The section is gone from the source but its frames remain. Stopped without removing anything.",
      originalPreserved: true,
      targetCopyConfirmed: true,
    };
  } else {
    const sectionToDelete = freshSection!;
    const pageFrames = sectionToDelete.frame_ids.filter((id) =>
      freshSourcePage.nodes.some((node) => node.id.value === id.value),
    );
    const topFrames = topLevelFrameIds(freshSourcePage, pageFrames);
    const deleteOps: Operation[] = [
      { kind: "DeleteSection", page_id: freshSourcePage.id, id: sectionToDelete.id },
      ...topFrames.map((id): Operation => ({ kind: "DeleteNode", id })),
    ];
    const sourceStore = new DocumentStore({
      document: freshSourceDocument,
      ...(sourceFresh.value.history ? { history: sourceFresh.value.history } : {}),
    });
    const applied = sourceStore.applyBatch({
      expected_revision: sourceStore.getRevision(),
      idempotency_key: `${moveId}:source`,
      operations: deleteOps,
    });
    if (!applied.ok) {
      return {
        ok: false,
        stage: "source-write",
        message: `Could not remove the section from the source: ${applied.error.message}`,
        originalPreserved: true,
        targetCopyConfirmed: true,
      };
    }
    const committed = await repository.commit({
      projectId: input.sourceProjectId,
      expectedRevision: sourceFresh.value.revision,
      document: snapshotView(sourceStore.getSnapshot()),
      history: sourceStore.exportHistory(),
      namedPoints: sourceFresh.value.namedPoints,
    });
    if (!committed.ok) {
      return {
        ok: false,
        stage: "source-write",
        message: `Could not store the change of the source: ${committed.error.message}`,
        originalPreserved: true,
        targetCopyConfirmed: true,
      };
    }
    const sourceConfirmed = await repository.open(input.sourceProjectId);
    if (!sourceConfirmed.ok) {
      return {
        ok: false,
        stage: "source-verify",
        message: `Could not read the source back: ${sourceConfirmed.error.message}`,
        originalPreserved: false,
        targetCopyConfirmed: true,
      };
    }
    const confirmedPage = sourceConfirmed.value.document.manifest.pages.find(
      (page) => page.id.value === input.sourcePageId,
    );
    const confirmedSection = findSection(confirmedPage, input.sectionId);
    const leftoverFrames = freshFrameIds.filter((id) =>
      confirmedPage?.nodes.some((node) => node.id.value === id.value),
    );
    if (confirmedSection || leftoverFrames.length > 0) {
      return {
        ok: false,
        stage: "source-verify",
        message: "After saving, the source still holds the section or its frames.",
        originalPreserved: false,
        targetCopyConfirmed: true,
      };
    }
    return {
      ok: true,
      moveId,
      targetSectionId,
      targetProjectId: input.targetProjectId,
      targetPageId: input.targetPageId,
      targetRevision,
      targetDocumentRevision: reusedTargetCopy ? targetDocumentRevision : targetDocument.manifest.revision,
      sourceProjectId: input.sourceProjectId,
      sourcePageId: input.sourcePageId,
      sourceRevision: sourceConfirmed.value.revision,
      sourceDocumentRevision: sourceConfirmed.value.document.manifest.revision,
      copiedAssetHashes,
      reusedTargetCopy,
      sourceAlreadyDeleted: false,
    };
  }

  return {
    ok: true,
    moveId,
    targetSectionId,
    targetProjectId: input.targetProjectId,
    targetPageId: input.targetPageId,
    targetRevision,
    targetDocumentRevision,
    sourceProjectId: input.sourceProjectId,
    sourcePageId: input.sourcePageId,
    sourceRevision: sourceFresh.value.revision,
    sourceDocumentRevision: freshSourceDocument.manifest.revision,
    copiedAssetHashes,
    reusedTargetCopy,
    sourceAlreadyDeleted,
  };
}

