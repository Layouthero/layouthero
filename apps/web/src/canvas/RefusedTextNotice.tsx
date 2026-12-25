import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import type { NewText } from "./newText.ts";
import type { StyledRange, TextListItem } from "@layouthero/core";

/** One edit of a text on the canvas. It keeps its own layer and page, whatever is open when it ends. */
export interface InlineEditSession {
  key: number;
  nodeId: string;
  pageId: string;
  name: string;
  /** The characters of the layer when the edit began, or when they were last written. */
  opened: string;
  /** The same for the styles of its parts. */
  openedRuns?: StyledRange[] | undefined;
  /** The same for its list items. */
  openedItems?: TextListItem[] | undefined;
  draftText?: string | undefined;
  draftRuns?: StyledRange[] | undefined;
  draftItems?: TextListItem[] | undefined;
  /** The layer is not in the document yet: the first text that is written makes it (P1-B-07). */
  create?: NewText;
}

/** A typed text the document did not take (P0-B-01). */
export interface RefusedText {
  session: InlineEditSession;
  characters: string;
  runs?: StyledRange[] | undefined;
  items?: TextListItem[] | undefined;
  message: string;
}

/** Refused texts by document: going to another stage of the project takes the canvas away, not the text. */
const kept = new Map<string, RefusedText>();

export function useRefusedText(documentId: string): [RefusedText | null, (next: RefusedText | null) => void] {
  const [refused, setRefused] = React.useState<RefusedText | null>(() => kept.get(documentId) ?? null);
  const keep = React.useCallback(
    (next: RefusedText | null) => {
      if (next) kept.set(documentId, next);
      else kept.delete(documentId);
      setRefused(next);
    },
    [documentId],
  );
  return [refused, keep];
}

export interface RefusedTextNoticeProps {
  refused: RefusedText;
  canReopen: boolean;
  onReopen: () => void;
  onClose: () => void;
}

/** Keeps a refused text in reach: why it was refused, the text itself, and what can be done with it. */
export const RefusedTextNotice: React.FC<RefusedTextNoticeProps> = ({ refused, canReopen, onReopen, onClose }) => {
  const { t } = useI18n();
  const [copied, setCopied] = React.useState(false);
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const stop = (event: React.SyntheticEvent) => event.stopPropagation();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(refused.characters);
      setCopied(true);
    } catch {
      // No access to the clipboard: the text is selected, so the usual shortcut copies it.
      textRef.current?.focus();
      textRef.current?.select();
    }
  };
  return (
    <div
      className="lh-canvas-refused-text"
      role="alert"
      data-testid="refused-text"
      data-inline-editor="refused"
      onPointerDown={stop}
      onDoubleClick={stop}
      onKeyDown={stop}
      onKeyUp={stop}
      onWheel={stop}
    >
      <p>
        <strong>{t("inlineText.refused", { name: refused.session.name })}</strong> {refused.message}{" "}
        {t(canReopen ? "inlineText.refusedReopen" : "inlineText.refusedCopy")}
      </p>
      <textarea
        ref={textRef}
        className="lh-canvas-inline-textarea"
        aria-label={t("inlineText.refusedText")}
        readOnly
        rows={Math.min(5, refused.characters.split("\n").length + 1)}
        value={refused.characters}
        dir="auto"
      />
      <div className="lh-canvas-inline-actions">
        {canReopen ? (
          <button type="button" className="lh-button lh-button--primary lh-button--compact" onClick={onReopen}>
            {t("inlineText.reopen")}
          </button>
        ) : null}
        <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={() => void copy()}>
          {t(copied ? "inlineText.copied" : "inlineText.copy")}
        </button>
        <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={onClose}>
          {t("inlineText.discard")}
        </button>
      </div>
    </div>
  );
};
