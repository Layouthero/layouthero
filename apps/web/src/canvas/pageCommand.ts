import { createId, type Document, type Id } from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";
import { translateNow } from "../i18n/index.ts";

export const MAX_PAGE_NAME_LENGTH = 80;

export type PageCommand =
  | { ok: true; pageId: string; batch: CanvasBatch }
  | { ok: false; message: string };

export function validatePageName(
  raw: string,
): { ok: true; name: string } | { ok: false; message: string } {
  const name = raw.trim();
  if (name.length === 0) {
    return { ok: false, message: translateNow("cmd.page.nazwaStronyNieMozeByc") };
  }
  if (name.length > MAX_PAGE_NAME_LENGTH) {
    return {
      ok: false,
      message: translateNow("cmd.page.nazwaStronyMozeMiecNajwyzej", { maxPageNameLength: MAX_PAGE_NAME_LENGTH }),
    };
  }
  return { ok: true, name };
}

export function nextPageName(document: Document): string {
  const used = new Set(document.manifest.pages.map((page) => page.name));
  let index = 1;
  while (used.has(translateNow("page.defaultName", { n: index }))) index += 1;
  return translateNow("page.defaultName", { n: index });
}

function idInUse(document: Document, id: Id): boolean {
  if (document.manifest.document_id.value === id.value || document.manifest.project_id.value === id.value) {
    return true;
  }
  if (
    document.manifest.pages.some(
      (page) =>
        page.id.value === id.value ||
        page.nodes.some((node) => node.id.value === id.value) ||
        (page.sections?.some((section) => section.id.value === id.value) ?? false),
    )
  ) {
    return true;
  }
  if (document.tokens.some((token) => token.id.value === id.value)) return true;
  return document.components.some(
    (component) =>
      component.id.value === id.value || component.nodes.some((node) => node.id.value === id.value),
  );
}

export function createPageCommand(input: { document: Document; name?: string }): PageCommand {
  const validated = validatePageName(input.name ?? nextPageName(input.document));
  if (!validated.ok) return validated;
  let id = createId();
  while (idInUse(input.document, id)) id = createId();
  return {
    ok: true,
    pageId: id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `create-page:${id.value}`,
      operations: [{ kind: "CreatePage", id, name: validated.name }],
    },
  };
}

export function renamePageCommand(input: {
  document: Document;
  pageId: string;
  name: string;
}): PageCommand {
  const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.page.pageIsNotInThis", { pageId: input.pageId }) };
  }
  const validated = validatePageName(input.name);
  if (!validated.ok) return validated;
  return {
    ok: true,
    pageId: page.id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `rename-page:${page.id.value}:${input.document.manifest.revision}`,
      operations: [{ kind: "RenamePage", id: page.id, name: validated.name }],
    },
  };
}

export function reorderPageCommand(input: {
  document: Document;
  pageId: string;
  newIndex: number;
}): PageCommand {
  const pages = input.document.manifest.pages;
  const currentIndex = pages.findIndex((item) => item.id.value === input.pageId);
  if (currentIndex < 0) {
    return { ok: false, message: translateNow("cmd.page.pageIsNotInThis", { pageId: input.pageId }) };
  }
  if (!Number.isInteger(input.newIndex) || input.newIndex < 0 || input.newIndex >= pages.length) {
    return { ok: false, message: translateNow("cmd.page.nieprawidlowaPozycjaStrony") };
  }
  const page = pages[currentIndex]!;
  if (currentIndex === input.newIndex) {
    return {
      ok: true,
      pageId: page.id.value,
      batch: { expected_revision: input.document.manifest.revision, operations: [] },
    };
  }
  return {
    ok: true,
    pageId: page.id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `reorder-page:${page.id.value}:${input.newIndex}:${input.document.manifest.revision}`,
      operations: [{ kind: "ReorderPage", id: page.id, index: input.newIndex }],
    },
  };
}

export type DeletePageCommand =
  | {
      ok: true;
      nextActivePageId: string;
      replacedWithSafeEmptyPage: boolean;
      batch: CanvasBatch;
    }
  | { ok: false; message: string };

export function deletePageCommand(input: {
  document: Document;
  pageId: string;
  replacementName?: string;
}): DeletePageCommand {
  const pages = input.document.manifest.pages;
  const index = pages.findIndex((item) => item.id.value === input.pageId);
  if (index < 0) {
    return { ok: false, message: translateNow("cmd.page.pageIsNotInThis", { pageId: input.pageId }) };
  }
  const target = pages[index]!;
  if (pages.length <= 1) {
    const validated = validatePageName(input.replacementName ?? translateNow("page.defaultName", { n: 1 }));
    if (!validated.ok) return validated;
    let replacementId = createId();
    while (idInUse(input.document, replacementId)) replacementId = createId();
    return {
      ok: true,
      nextActivePageId: replacementId.value,
      replacedWithSafeEmptyPage: true,
      batch: {
        expected_revision: input.document.manifest.revision,
        idempotency_key: `delete-last-page:${target.id.value}:${replacementId.value}`,
        operations: [
          {
            kind: "DeletePage",
            id: target.id,
            replacement_page: { id: replacementId, name: validated.name },
          },
        ],
      },
    };
  }
  const nextActive = pages[index + 1] ?? pages[index - 1]!;
  return {
    ok: true,
    nextActivePageId: nextActive.id.value,
    replacedWithSafeEmptyPage: false,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `delete-page:${target.id.value}:${input.document.manifest.revision}`,
      operations: [{ kind: "DeletePage", id: target.id }],
    },
  };
}

export type SectionCommand =
  | { ok: true; sectionId: string; batch: CanvasBatch }
  | { ok: false; message: string };

export function validateSectionName(
  raw: string,
): { ok: true; name: string } | { ok: false; message: string } {
  const name = raw.trim();
  if (name.length === 0) {
    return { ok: false, message: translateNow("cmd.page.nazwaSekcjiNieMozeByc") };
  }
  if (name.length > MAX_PAGE_NAME_LENGTH) {
    return {
      ok: false,
      message: translateNow("cmd.page.nazwaSekcjiMozeMiecNajwyzej", { maxPageNameLength: MAX_PAGE_NAME_LENGTH }),
    };
  }
  return { ok: true, name };
}

export function nextSectionName(document: Document, pageId: string): string {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  const used = new Set((page?.sections ?? []).map((sec) => sec.name));
  let index = 1;
  while (used.has(translateNow("sections.defaultName", { index }))) index += 1;
  return translateNow("sections.defaultName", { index });
}

export function createSectionCommand(input: {
  document: Document;
  pageId: string;
  name?: string;
  frameIds?: readonly string[];
}): SectionCommand {
  const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.page.pageIsNotInThis", { pageId: input.pageId }) };
  }
  const validated = validateSectionName(input.name ?? nextSectionName(input.document, input.pageId));
  if (!validated.ok) return validated;

  const uniqueFrames = [...new Set(input.frameIds ?? [])];
  for (const frameId of uniqueFrames) {
    const node = page.nodes.find((n) => n.id.value === frameId);
    if (!node) {
      return { ok: false, message: translateNow("cmd.page.ramkaNieNalezyDoTej", { frameId }) };
    }
    if (node.kind !== "frame") {
      return { ok: false, message: translateNow("cmd.page.sekcjaMozeGrupowacWylacznieRamki", { name: node.name, kind: node.kind }) };
    }
  }

  let id = createId();
  while (idInUse(input.document, id)) id = createId();
  return {
    ok: true,
    sectionId: id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `create-section:${id.value}`,
      operations: [
        {
          kind: "CreateSection",
          page_id: page.id,
          id,
          name: validated.name,
          frame_ids: uniqueFrames.map((value) => ({ value })),
        },
      ],
    },
  };
}

export function renameSectionCommand(input: {
  document: Document;
  pageId: string;
  sectionId: string;
  name: string;
}): SectionCommand {
  const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.page.pageIsNotInThis", { pageId: input.pageId }) };
  }
  const section = page.sections?.find((item) => item.id.value === input.sectionId);
  if (!section) {
    return { ok: false, message: translateNow("cmd.page.sectionIsNotOnThis", { sectionId: input.sectionId }) };
  }
  const validated = validateSectionName(input.name);
  if (!validated.ok) return validated;
  return {
    ok: true,
    sectionId: section.id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `rename-section:${section.id.value}:${input.document.manifest.revision}`,
      operations: [{ kind: "RenameSection", page_id: page.id, id: section.id, name: validated.name }],
    },
  };
}

export function deleteSectionCommand(input: {
  document: Document;
  pageId: string;
  sectionId: string;
}): SectionCommand {
  const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.page.pageIsNotInThis", { pageId: input.pageId }) };
  }
  const section = page.sections?.find((item) => item.id.value === input.sectionId);
  if (!section) {
    return { ok: false, message: translateNow("cmd.page.sectionIsNotOnThis", { sectionId: input.sectionId }) };
  }
  return {
    ok: true,
    sectionId: section.id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `delete-section:${section.id.value}:${input.document.manifest.revision}`,
      operations: [{ kind: "DeleteSection", page_id: page.id, id: section.id }],
    },
  };
}

export function setSectionFramesCommand(input: {
  document: Document;
  pageId: string;
  sectionId: string;
  frameIds: readonly string[];
}): SectionCommand {
  const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.page.pageIsNotInThis", { pageId: input.pageId }) };
  }
  const section = page.sections?.find((item) => item.id.value === input.sectionId);
  if (!section) {
    return { ok: false, message: translateNow("cmd.page.sectionIsNotOnThis", { sectionId: input.sectionId }) };
  }
  const uniqueFrames = [...new Set(input.frameIds)];
  for (const frameId of uniqueFrames) {
    const node = page.nodes.find((n) => n.id.value === frameId);
    if (!node) {
      return { ok: false, message: translateNow("cmd.page.ramkaNieNalezyDoTej", { frameId }) };
    }
    if (node.kind !== "frame") {
      return { ok: false, message: translateNow("cmd.page.sekcjaMozeGrupowacWylacznieRamki", { name: node.name, kind: node.kind }) };
    }
  }
  return {
    ok: true,
    sectionId: section.id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `set-section-frames:${section.id.value}:${input.document.manifest.revision}`,
      operations: [
        {
          kind: "SetSectionFrames",
          page_id: page.id,
          id: section.id,
          frame_ids: uniqueFrames.map((value) => ({ value })),
        },
      ],
    },
  };
}
