import * as React from "react";
import { parseId, previewPushOverrides, type Document } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { valueWords } from "./pushWords.ts";

/**
 * The push, shown before anything happens: which values go into the component, how many
 * instances change, how many keep their own value, and which values cannot be pushed and why.
 * A refusal is a reason in words and no push.
 */
export const PushOverridesDialog: React.FC<{
  document: Document;
  instanceId: string;
  keys?: readonly string[];
  onClose: () => void;
  onPush: (keys?: readonly string[]) => void;
}> = ({ document, instanceId, keys, onClose, onPush }) => {
  const { t, tCount } = useI18n();
  const preview = React.useMemo(() => previewPushOverrides(document, parseId(instanceId), keys), [document, instanceId, keys]);
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={preview.componentName ? t("instPush.title", { name: preview.componentName }) : t("instPush.titleNameless")}
      size="medium"
      actions={
        <>
          <Button variant="ghost" data-autofocus onClick={onClose}>
            {preview.ok ? t("complib.removeAxisCancel") : t("instPush.close")}
          </Button>
          {preview.ok ? (
            <Button data-testid="inst-push-confirm" onClick={() => onPush(keys)}>
              {t("instPush.push")}
            </Button>
          ) : null}
        </>
      }
    >
      {!preview.ok ? (
        <p data-testid="inst-push-refusal" role="status">
          {preview.reason === "pinned"
            ? t("instPush.refused.pinned", { version: preview.version ?? "" })
            : preview.reason === "source-waiting"
              ? t("instPush.refused.source-waiting", { name: preview.componentName ?? "", key: preview.keyValue ? valueWords(t, preview.keyValue) : "" })
              : preview.reason === "variant-rule"
                ? t("instPush.refused.variant-rule", { name: preview.componentName ?? "", key: preview.keyValue ? valueWords(t, preview.keyValue) : "" })
                : preview.reason === "locked-source"
                  ? t("instPush.refused.locked-source", { name: preview.componentName ?? "" })
                  : preview.reason === "not-found"
                    ? t("instPush.refused.not-found")
                    : t("instPush.refused.nothing-to-push")}
        </p>
      ) : (
        <>
          <p>{t("instPush.body")}</p>
          {preview.memberOf ? <p>{t("instPush.member", { member: preview.memberOf.memberName, set: preview.memberOf.setName })}</p> : null}
          <p className="lh-inspector-group-label">{t("instPush.values")}</p>
          <ul data-testid="inst-push-values">
            {preview.values.map((value) => (
              <li key={value.key}>{valueWords(t, value)}</li>
            ))}
          </ul>
          {preview.changes > 0 ? <p data-testid="inst-push-changes">{tCount("instPush.changes", preview.changes)}</p> : null}
          {preview.keepsOwn > 0 ? <p data-testid="inst-push-keeps-own">{tCount("instPush.keepsOwn", preview.keepsOwn)}</p> : null}
          {preview.kept.length > 0 ? (
            <>
              <p className="lh-inspector-group-label">{t("instPush.kept")}</p>
              <ul data-testid="inst-push-kept">
                {preview.kept.map((kept) => (
                  <li key={kept.key}>
                    {valueWords(t, kept)} — {t(`instPush.kept.${kept.reason}` as MessageKey)}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}
    </ConfirmDialog>
  );
};
