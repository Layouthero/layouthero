// The headings and landmarks of a page in the order the export writes them (`export.elements.1`).
import * as React from "react";
import { normalizedElement, type Document, type ElementTag } from "@layouthero/core";
import { pageOutline, type OutlineEntry } from "@layouthero/export";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { useI18n } from "../i18n/index.ts";
import { elementMarkText, elementName } from "../i18n/elementNames.ts";
import { selectionBlockIn } from "./selection.ts";
import type { CanvasBatch } from "./types.ts";
import "./element.css";

const LEVELS = [1, 2, 3, 4, 5, 6] as const;

export const PageOutline: React.FC<{
  document: Document;
  pageId: string;
  selection: readonly string[];
  onSelect: (ids: string[]) => void;
  /** Without it the levels are only shown. */
  onCommand?: (batch: CanvasBatch) => { ok: true } | { ok: false; error: { code: string; message: string } };
}> = ({ document, pageId, selection, onSelect, onCommand }) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [fault, setFault] = React.useState<string | null>(null);
  // Worked out only while it is looked at: it expands every instance of the page.
  const entries = React.useMemo(() => (open ? pageOutline(document, pageId) : []), [open, document, pageId]);

  // A locked layer, or one in a locked frame, keeps its level, as it keeps its tag in the inspector.
  const layers = React.useMemo(() => new Map(document.manifest.pages.find((page) => page.id.value === pageId)?.nodes.map((node) => [node.id.value, node])), [document, pageId]);

  const setLevel = (entry: OutlineEntry, level: number) => {
    const node = document.manifest.pages.find((page) => page.id.value === pageId)?.nodes.find((item) => item.id.value === entry.layerId);
    if (!node || !onCommand) return;
    const applied = onCommand({
      expected_revision: document.manifest.revision,
      operations: [{ kind: "UpdateNode", id: node.id, patch: { element: normalizedElement({ ...node.element, tag: `h${level}` as ElementTag }) ?? null } }],
    });
    setFault(applied.ok ? null : commandErrorText(applied.error));
  };

  return (
    <details className="lh-outline" data-testid="page-outline" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t("outline.title")}</summary>
      {open && entries.length === 0 ? <p className="lh-inspector-hint">{t("outline.empty")}</p> : null}
      {entries.length > 0 ? (
        <ul>
          {entries.map((entry, index) => {
            const name = elementName(t, entry.tag as ElementTag);
            return (
              <li key={`${entry.layerId}-${index}`} style={{ paddingInlineStart: Math.min(entry.depth, 6) * 12 }}>
                <button
                  type="button"
                  className="lh-outline-entry"
                  data-outline-layer={entry.layerId}
                  title={entry.title}
                  aria-current={selection.includes(entry.layerId) ? "true" : undefined}
                  aria-label={entry.editable ? `${name}: ${entry.title}` : t("outline.entryInComponent", { name, title: entry.title })}
                  onClick={() => onSelect([entry.layerId])}
                >
                  <span className="lh-element-mark" aria-hidden="true">{elementMarkText(entry.tag)}</span>
                  <span className="lh-outline-title" dir="auto">{entry.title}</span>
                </button>
                {entry.level && !entry.levelFixed && entry.editable && onCommand ? (
                  <select className="lh-inspector-input" aria-label={t("outline.level", { title: entry.title })} data-outline-level={entry.layerId} disabled={!selectionBlockIn(layers, entry.layerId).ok} value={entry.level} onChange={(event) => setLevel(entry, Number(event.currentTarget.value))}>
                    {LEVELS.map((level) => (
                      <option key={level} value={level}>{elementMarkText(`h${level}`)}</option>
                    ))}
                  </select>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {fault ? <p role="alert" className="lh-inspector-hint">{fault}</p> : null}
    </details>
  );
};
