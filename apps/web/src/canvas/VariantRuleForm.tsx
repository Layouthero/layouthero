import * as React from "react";
import type { Component, Document } from "@layouthero/core";
import { ColourField } from "../components/ColourField.tsx";
import { hexOf } from "../components/colour.ts";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { overrideKeyLabel, type ComponentCommandResult } from "./componentCommand.ts";
import { layersInOrder, readPaint, removeRuleCommand, ruleKinds, ruleOf, ruleValue, setRuleCommand, type RuleKind, type RuleValue } from "./variantRule.ts";
import "./variantRule.css";

const NAMES = { colour: "complib.rule.colour", visible: "complib.rule.visible", text: "complib.rule.text" } as const;

/** What one combination of variants changes: a colour, a text or whether a layer is shown. */
export const VariantRuleForm: React.FC<{
  document: Document;
  component: Component;
  run: (built: ComponentCommandResult, message: string) => boolean;
}> = ({ document, component, run }) => {
  const { t } = useI18n();
  const id = React.useId();
  const [chosen, setChosen] = React.useState<Record<string, string>>({});
  const [layerId, setLayerId] = React.useState("");
  const [wanted, setWanted] = React.useState<RuleKind>("colour");
  const [draft, setDraft] = React.useState<{ of: string; value: RuleValue } | null>(null);

  const combination = Object.fromEntries(
    (component.variant_axes ?? []).map(({ name, values, default_value }) => [name, values.includes(chosen[name] ?? "") ? chosen[name]! : (default_value ?? values[0] ?? "")]),
  );
  const layers = layersInOrder(component);
  const node = (layers.find((layer) => layer.node.id.value === layerId) ?? layers[0])?.node;
  if (!node) return null;
  const kinds = ruleKinds(node);
  const kind = kinds.includes(wanted) ? wanted : kinds[0]!;
  const { set, base } = ruleValue(component, combination, node, kind);
  const of = JSON.stringify([component.id.value, combination, node.id.value, kind]);
  const value = (draft?.of === of ? draft.value : null) ?? set ?? base;
  const change = (next: RuleValue) => setDraft({ of, value: next });
  const tokens = document.tokens.filter((token) => token.kind.kind === "color");
  const tokenId = value?.kind === "colour" && "tokenId" in value ? value.tokenId : "";
  const ownColour = value?.kind === "colour" && "colour" in value ? value.colour : null;
  const rules = Object.entries(ruleOf(component, combination)?.properties ?? {});

  /** The value of a rule in words; what this form has no field for is only named. */
  const said = (key: string, raw: unknown): string => {
    if (typeof raw === "boolean") return t(raw ? "complib.rule.shown" : "complib.rule.hidden");
    if (key.endsWith("text.characters")) return String(raw);
    const token = (raw as { token_id?: unknown } | null)?.token_id;
    if (typeof token === "string") return document.tokens.find((item) => item.id.value === token)?.name ?? token;
    const colour = readPaint(raw);
    return colour ? hexOf(colour) : typeof raw === "number" ? String(raw) : "";
  };

  return (
    <form
      className="lh-library-form"
      data-testid="variant-rule-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (value && run(setRuleCommand(document, component, combination, node.id.value, value), t("complib.msg.ruleSaved"))) setDraft(null);
      }}
    >
      <span className="lh-inspector-group-label">{t("complib.comboProps")}</span>
      <div className="lh-inspector-grid">
        {(component.variant_axes ?? []).map((axis) => (
          <div key={axis.name} className="lh-inspector-field">
            <label htmlFor={`${id}-axis-${axis.name}`}>{axis.name}</label>
            <select
              id={`${id}-axis-${axis.name}`}
              className="lh-inspector-input"
              value={combination[axis.name]}
              onChange={(event) => {
                const next = event.currentTarget.value;
                setChosen((current) => ({ ...current, [axis.name]: next }));
              }}
            >
              {axis.values.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
        ))}
      </div>
      {rules.length > 0 ? (
        <ul className="lh-variant-rules" data-testid="variant-rules">
          {rules.map(([key, raw]) => {
            const what = overrideKeyLabel(component, key);
            return (
              <li key={key}>
                <span className="lh-inspector-hint" dir="auto">{[what, said(key, raw)].filter(Boolean).join(": ")}</span>
                <button
                  type="button"
                  className="lh-inspector-button lh-surface-quiet"
                  aria-label={t("complib.rule.removeNamed", { what })}
                  onClick={() => run(removeRuleCommand(document, component, combination, key), t("complib.msg.ruleRemoved"))}
                >
                  {t("complib.rule.remove")}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="lh-inspector-hint">{t("complib.rule.none")}</p>
      )}
      <div className="lh-inspector-grid">
        <div className="lh-inspector-field">
          <label htmlFor={`${id}-layer`}>{t("complib.rule.layer")}</label>
          <select id={`${id}-layer`} className="lh-inspector-input" value={node.id.value} onChange={(event) => setLayerId(event.currentTarget.value)}>
            {layers.map((layer) => (
              <option key={layer.node.id.value} value={layer.node.id.value}>
                {layer.depth === 0 ? t("complib.rule.whole") : `${"\u00a0\u00a0".repeat(layer.depth - 1)}${layerLabel(layer.node.name)}`}
              </option>
            ))}
          </select>
        </div>
        <div className="lh-inspector-field">
          <label htmlFor={`${id}-kind`}>{t("complib.ruleProp")}</label>
          <select id={`${id}-kind`} className="lh-inspector-input" value={kind} onChange={(event) => setWanted(event.currentTarget.value as RuleKind)}>
            {kinds.map((item) => <option key={item} value={item}>{t(NAMES[item])}</option>)}
          </select>
        </div>
      </div>
      {kind === "colour" ? (
        <div className="lh-inspector-grid">
          <div className="lh-inspector-field">
            <label htmlFor={`${id}-token`}>{t("complib.fillToken")}</label>
            <select
              id={`${id}-token`}
              className="lh-inspector-input"
              value={tokenId}
              onChange={(event) => {
                const next = event.currentTarget.value;
                change(next ? { kind: "colour", tokenId: next } : { kind: "colour", colour: readPaint(node.paint) ?? { r: 0, g: 0, b: 0, a: 255 } });
              }}
            >
              <option value="">{t("complib.fillTokenNone")}</option>
              {tokens.map((token) => <option key={token.id.value} value={token.id.value}>{token.name}</option>)}
            </select>
          </div>
          {tokenId === "" ? (
            <div className="lh-inspector-field">
              <label htmlFor={`${id}-colour`}>{t("complib.rule.colour")}</label>
              <ColourField key={of} id={`${id}-colour`} name={t("complib.rule.colour")} value={ownColour} onChange={(colour) => change({ kind: "colour", colour })} />
            </div>
          ) : null}
        </div>
      ) : null}
      {kind === "visible" ? (
        <div className="lh-inspector-field">
          <label htmlFor={`${id}-visible`}>{t("complib.rule.visible")}</label>
          <select
            id={`${id}-visible`}
            className="lh-inspector-input"
            value={value?.kind === "visible" && !value.visible ? "hidden" : "shown"}
            onChange={(event) => change({ kind: "visible", visible: event.currentTarget.value === "shown" })}
          >
            <option value="shown">{t("complib.rule.shown")}</option>
            <option value="hidden">{t("complib.rule.hidden")}</option>
          </select>
        </div>
      ) : null}
      {kind === "text" ? (
        <div className="lh-inspector-field">
          <label htmlFor={`${id}-text`}>{t("complib.rule.text")}</label>
          <textarea
            id={`${id}-text`}
            className="lh-inspector-input"
            rows={2}
            dir="auto"
            value={value?.kind === "text" ? value.text : ""}
            onChange={(event) => change({ kind: "text", text: event.currentTarget.value })}
          />
        </div>
      ) : null}
      <button type="submit" className="lh-inspector-button" disabled={value === null}>
        {t("complib.saveRule")}
      </button>
    </form>
  );
};
