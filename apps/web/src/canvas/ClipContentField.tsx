// Whether one or several frames cut what is outside them (`paint.clip.1`).
import * as React from "react";
import { clipsContent, type Document, type Node } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";

export const ClipContentField: React.FC<{
  document: Document;
  frames: readonly Node[];
  disabled: boolean;
  apply: (built: NodeCommandResult) => boolean;
}> = ({ document, frames, disabled, apply }) => {
  const { t } = useI18n();
  const clipping = frames.filter((frame) => clipsContent(frame)).length;
  const box = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (box.current) box.current.indeterminate = clipping > 0 && clipping < frames.length;
  });
  const set = (clip: boolean) =>
    apply({
      ok: true,
      batch: {
        expected_revision: document.manifest.revision,
        operations: frames
          .filter((frame) => clipsContent(frame) !== clip)
          .map((frame) => ({ kind: "UpdateNode" as const, id: frame.id, patch: { clip_content: clip ? null : false } })),
      },
    });
  return (
    <label className="lh-surface-check">
      <input ref={box} type="checkbox" checked={clipping === frames.length} disabled={disabled} onChange={(event) => set(event.currentTarget.checked)} />
      {t("inspector.clipContent")}
    </label>
  );
};
