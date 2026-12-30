// The Code tab of the inspector: the rule the export writes for the chosen layer, from the same function.
import * as React from "react";
import type { Document, Node } from "@layouthero/core";
import type { NodeCssExport } from "@layouthero/export";
import { CodeEditContext } from "./codeEdit/context.ts";
import type { CodeRefusal } from "./codeEdit/generate.ts";
import { LayerCssView } from "../export/LayerCssView.tsx";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";

export const LayerCode: React.FC<{ document: Document; node: Node; header: React.ReactNode; status: React.ReactNode }> = ({ document, node, header, status }) => {
  const { t } = useI18n();
  const [result, setResult] = React.useState<{ document: Document; rules: Map<string, NodeCssExport> | null } | null>(null);
  React.useEffect(() => {
    let live = true;
    // The exporter is loaded with the first look at code, and it waits until a row of edits is over.
    const timer = window.setTimeout(() => {
      void import("@layouthero/export")
        .then(({ exportNodeCss }) =>
          exportNodeCss(document, { width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, format: "html" }),
        )
        .catch(() => null)
        .then((rules) => live && setResult({ document, rules }));
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [document]);
  // Only a frame is edited as code; a component copy looks like one, so it says why it is not.
  const openCode = React.useContext(CodeEditContext);
  const editable = openCode !== null && (node.kind === "frame" || node.kind === "instance");
  const [refusal, setRefusal] = React.useState<{ id: string; reason: CodeRefusal | null } | null>(null);
  React.useEffect(() => {
    if (!editable) return undefined;
    let live = true;
    const timer = window.setTimeout(() => {
      void import("./codeEdit/generate.ts").then(({ codeOfFrame }) => {
        const made = codeOfFrame(document, node.id.value);
        if (live) setRefusal({ id: node.id.value, reason: made.ok ? null : made.reason });
      });
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [document, editable, node.id.value]);
  const known = editable && refusal?.id === node.id.value ? refusal : null;
  const entry = result?.rules?.get(node.id.value);
  const tokenNames = React.useMemo(() => new Map(document.tokens.map((token) => [token.id.value, token.name])), [document.tokens]);
  return (
    <div className="lh-inspector" data-selection-id={node.id.value} data-selection-ids={node.id.value} data-testid="layer-code" aria-busy={result?.document !== document}>
      {header}
      {status}
      {known && known.reason === null ? (
        <button type="button" className="lh-inspector-button" onClick={() => openCode!(node.id.value)}>{t("codeEdit.open")}</button>
      ) : known ? (
        <p className="lh-inspector-hint">{t(`codeEdit.reason.${known.reason!}`)}</p>
      ) : null}
      {entry ? (
        <LayerCssView entry={entry} label={layerLabel(node.name)} tokenNames={tokenNames} short controls />
      ) : result ? (
        <p className="lh-inspector-status lh-inspector-status--error" role="alert">{t("inspector.code.failed")}</p>
      ) : (
        <p className="lh-inspector-hint" role="status">{t("inspector.code.loading")}</p>
      )}
      <p className="lh-inspector-hint">{t("inspector.code.hint")}</p>
    </div>
  );
};
