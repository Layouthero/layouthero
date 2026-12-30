// V5-F11: the words of several texts, changed together. Each keeps its own until something is typed here, and
// leaving the field never writes an empty text.

import * as React from "react";
import type { Document, Node, Operation } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";

export function MultiTextContent({ document, nodes, idPrefix, apply }: {
  document: Document;
  /** The text layers that the edit may change. */
  nodes: readonly Node[];
  idPrefix: string;
  apply: (built: NodeCommandResult, label: string) => boolean;
}) {
  const { t } = useI18n();
  /** Null: nothing was typed, and nothing will be written. */
  const [typed, setTyped] = React.useState<string | null>(null);
  const composing = React.useRef(false);
  const words = nodes.map((node) => node.text?.characters ?? "");
  const common = words.every((item) => item === words[0]) ? words[0]! : null;

  const commit = () => {
    if (typed === null || composing.current) return;
    setTyped(null);
    if (typed === "") return;
    const operations: Operation[] = nodes
      .filter((node) => node.text && node.text.characters !== typed)
      .map((node) => ({ kind: "UpdateNode", id: node.id, patch: { text: { ...node.text!, characters: typed } } }));
    apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations } }, t("inspector.textContent"));
  };

  return (
    <div className="lh-inspector-field">
      <label className="lh-sr-only" htmlFor={`${idPrefix}-text-content`}>{t("inspector.textContent")}</label>
      <textarea
        id={`${idPrefix}-text-content`}
        className="lh-inspector-textarea"
        rows={2}
        dir="auto"
        value={typed ?? common ?? ""}
        placeholder={common === null ? t("multi.mixed") : t("inspector.textPlaceholder")}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => (composing.current = false)}
        onChange={(event) => setTyped(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape" && typed !== null) {
            event.preventDefault();
            event.stopPropagation();
            setTyped(null);
          }
        }}
        onBlur={commit}
      />
    </div>
  );
}
