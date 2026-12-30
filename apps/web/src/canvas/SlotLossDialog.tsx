import * as React from "react";
import type { Component, Document, Operation } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";

/** What a change of the slots does to the content of one instance, as the refusal lists it. */
export interface SlotContentChange {
  instance_id: string;
  name: string;
  change: "removed" | "moved";
  slot?: string;
  layers: string[];
}

export interface SlotAsked {
  component: Component;
  operations: Operation[];
  done: string;
  level?: "done" | "info";
  content: SlotContentChange[];
}

const answered = (operations: readonly Operation[], keep: boolean): Operation[] =>
  operations.map((operation) =>
    operation.kind === "UpdateComponent" && operation.patch.slots !== undefined
      ? { ...operation, confirm: true, ...(keep ? { keep_content: true } : {}) }
      : operation,
  );

/**
 * The names of the locked layers that keep content where it is: an instance that loses some, a layer around it, or
 * one of those layers. The command refuses then, so no yes is asked for.
 */
function lockedAmong(document: Document, content: readonly SlotContentChange[]): string[] {
  const nodes = new Map(document.manifest.pages.flatMap((page) => page.nodes.map((node) => [node.id.value, node] as const)));
  const found = new Set<string>();
  for (const item of content) {
    if (item.change !== "removed") continue;
    for (const id of [item.instance_id, ...item.layers]) {
      for (let at = nodes.get(id); at; at = at.parent_id ? nodes.get(at.parent_id.value) : undefined) {
        if (at.locked) found.add(at.name);
      }
    }
  }
  return [...found];
}

/** C060: content of a slot is never removed or moved before the person has seen which, and said yes. */
export const SlotLossDialog: React.FC<{
  document: Document | undefined;
  asked: SlotAsked | null;
  onClose: () => void;
  onAnswer: (operations: Operation[]) => void;
}> = ({ document, asked, onClose, onAnswer }) => {
  const { t } = useI18n();
  const layers = new Map(document?.manifest.pages.flatMap((page) => page.nodes.map((node) => [node.id.value, node.name] as const)));
  const removes = asked?.content.some(({ change }) => change === "removed") ?? false;
  const locked = document && asked ? lockedAmong(document, asked.content) : [];
  const answer = (keep: boolean) => {
    if (asked) onAnswer(answered(asked.operations, keep));
  };
  return (
    <ConfirmDialog
      open={asked !== null}
      onClose={onClose}
      tone={removes ? "danger" : "default"}
      title={t("slotsrc.confirm.title", { name: asked?.component.name ?? "" })}
      actions={
        <>
          <Button variant="ghost" data-autofocus onClick={onClose}>
            {t("complib.removeAxisCancel")}
          </Button>
          {removes && locked.length === 0 ? (
            <Button variant="ghost" data-testid="slot-change-keep" onClick={() => answer(true)}>
              {t("slotsrc.confirm.keep")}
            </Button>
          ) : null}
          {locked.length === 0 ? (
            <Button variant={removes ? "danger" : "primary"} data-testid="slot-change-confirm" onClick={() => answer(false)}>
              {t(removes ? "slotsrc.confirm.remove" : "slotsrc.confirm.apply")}
            </Button>
          ) : null}
        </>
      }
    >
      {locked.length > 0 ? <p data-testid="slot-locked">{t("slotsrc.locked", { names: locked.join(", ") })}</p> : null}
      <ul className="lh-source-losses" data-testid="slot-losses">
        {asked?.content.map((item) => (
          <li key={`${item.instance_id} ${item.change} ${item.slot ?? ""}`} dir="auto">
            {t(item.change === "removed" ? "slotsrc.loss.removed" : "slotsrc.loss.moved", {
              instance: item.name,
              slot: item.slot ?? "",
              layers: item.layers.map((id) => layerWord(layers.get(id) ?? id)).join(", "),
            })}
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
};
