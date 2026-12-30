// Explore: what a direction changes, in words: "Background of the frame Hero: #F5F3EE to #FFF4E5", with the colors beside their codes.
// Everything here is read from the two documents; nothing is taken from what the model says about itself.
import * as React from "react";
import type { Document, Node } from "@layouthero/core";
import { fieldNames } from "../ai/AiOperationText.tsx";
import type { LayerDifference } from "../ai/layerDiff.ts";
import { useI18n } from "../i18n/index.ts";
import { ChangeValue, valueOf, type ReadableValue } from "./ChangeValue.tsx";

/** So many changes are told one by one; of more, the count and the ones on the largest layers. */
const TOLD = 2;

type Translate = ReturnType<typeof useI18n>["t"];

interface Change {
  key: string;
  words: string;
  from?: ReadableValue;
  to?: ReadableValue;
}

function nodesOf(document: Document): Map<string, Node> {
  return new Map([...document.manifest.pages, ...document.components].flatMap(({ nodes }) => nodes.map((node) => [node.id.value, node] as const)));
}

function subject(t: Translate, node: Node | undefined, name: string, field: string): string {
  if (field === "paint") return t(node?.kind === "frame" ? "explore.change.frameFill" : node?.kind === "text" ? "explore.change.textFill" : "explore.change.layerFill", { name });
  if (field === "text") return t("explore.change.characters", { name });
  return t("explore.change.field", { name, field: fieldNames(t, [field]) });
}

function changesOf(t: Translate, before: Document, after: Document, differences: readonly LayerDifference[]): Change[] {
  const [was, is] = [nodesOf(before), nodesOf(after)];
  const area = (id: string) => {
    const { width = 0, height = 0 } = (is.get(id) ?? was.get(id))?.geometry ?? {};
    return width * height;
  };
  // A layer that comes, goes or moves is told by itself; the list of its parent says nothing more.
  const moved = differences.some((entry) => entry.change !== "changed" || entry.fields.includes("parent_id"));
  return [...differences]
    .sort((a, b) => area(b.id) - area(a.id))
    .flatMap((entry): Change[] => {
      const name = entry.name.trim() || t("ai.subject.unnamedLayer");
      if (entry.change !== "changed") return [{ key: entry.id, words: t(`ai.diffView.${entry.change}`, { name }) }];
      const fields = entry.fields.filter((field) => field !== "children" || !moved);
      if (fields.length === 0) return [];
      const values = fields.map((field) => ({ field, from: valueOf(t, before, entry.id, field), to: valueOf(t, after, entry.id, field) }));
      // Values that read the same (a text with another size) would only puzzle.
      const told = values.filter(({ from, to }) => from && to && from.text !== to.text);
      if (told.length < values.length || values.length > TOLD) return [{ key: entry.id, words: t("explore.change.fields", { name, fields: fieldNames(t, fields) }) }];
      return told.map(({ field, from, to }) => ({ key: `${entry.id}:${field}`, words: subject(t, is.get(entry.id), name, field), from: from!, to: to! }));
    });
}

export function DirectionChanges({ before, after, differences, counts, complete, testId }: { before: Document; after: Document; differences: readonly LayerDifference[]; /** All changes by kind, counted. */ counts: string; /** Every change is one of a layer. */ complete: boolean; testId: string }): React.ReactElement {
  const { t } = useI18n();
  const changes = React.useMemo(() => changesOf(t, before, after, differences), [after, before, differences, t]);
  const none = t("explore.value.none");
  const few = complete && changes.length <= TOLD;
  return (
    <div className="lh-explore-changes" data-testid={testId}>
      {few && changes.length > 0 ? null : <p>{counts || t("explore.card.diff.none")}</p>}
      {!few && changes.length > 0 ? <p>{t("explore.change.largest")}</p> : null}
      {changes.length > 0 ? (
        <ul>
          {changes.slice(0, TOLD).map(({ key, words, from, to }) => (
            <li key={key}>
              {words}
              {from && to ? (
                from.text === none || to.text === none ? (
                  <>: <ChangeValue value={to} /> ({t("explore.change.before")} <ChangeValue value={from} />)</>
                ) : (
                  <>: <ChangeValue value={from} /> {t("explore.change.to")} <ChangeValue value={to} /></>
                )
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
