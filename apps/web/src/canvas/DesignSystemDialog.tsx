// "Check against the design system": hand-written values beside the variables of the file, one batch
// links the ticked ones. The data and the batch are the quality package's; this window only shows them.
import * as React from "react";
import {
  checkDesignValues,
  designValues,
  foreignValues,
  planLinkValues,
  type DesignKind,
  type DesignPlace,
  type DesignValue,
  type LinkPick,
} from "@layouthero/quality";
import type { ApplyResult, CommandResult, Document } from "@layouthero/core";
import { EditorDialog } from "../editor/EditorDialog.tsx";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { MANUAL_REVIEW_ACTOR } from "../routes/reviewManual.ts";
import { useI18n, type I18n } from "../i18n/index.ts";
import { layerWord, pageWord } from "../i18n/shownName.ts";
import { GrowingList } from "./GrowingList.tsx";
import type { CanvasBatch } from "./types.ts";

const placeLine = (place: { holderName: string; nodeName: string }) => `${pageWord(place.holderName)} / ${layerWord(place.nodeName)}`;

export interface DesignSystemDialogProps {
  open: boolean;
  document: Document;
  /** The value opened from a finding; the window scrolls to it and focuses its row. */
  initialKey?: string | null;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onClose: () => void;
  onStatus?: (message: string) => void;
  /** A place on a page selects its layer and closes the window. */
  onSelectPlace?: (place: DesignPlace) => void;
}

/** Whether a variable can reach a place is already said by `left`: a place with no reason takes one. */
const linkable = (value: DesignValue): boolean => value.places.some((place) => !place.left);

/** A first name for a variable that does not exist yet, in the language of the app. */
function proposal(value: DesignValue, t: I18n["t"]): string {
  if (value.kind === "color") return t("designSystem.proposal.color", { value: value.label.replace(/^#/, "") });
  if (value.kind === "spacing") return t("designSystem.proposal.spacing", { value: value.label });
  if (value.kind === "radius") return t("designSystem.proposal.radius", { value: value.label });
  const parts = value.label.split(" ");
  return t("designSystem.proposal.text_style", { value: parts.length >= 3 && /^\d+$/.test(parts[2]!) ? `${parts[0]} ${parts[2]}` : value.label });
}

type PickState =
  | { kind: "single"; checked: boolean }
  | { kind: "several"; tokenId: string; anyway: boolean }
  | { kind: "create"; checked: boolean; name: string };

function defaultPick(value: DesignValue, t: I18n["t"]): PickState | null {
  if (!linkable(value)) return null;
  if (value.matches.length === 1) return { kind: "single", checked: value.matches[0]!.differsIn === undefined };
  if (value.matches.length > 1) return { kind: "several", tokenId: "", anyway: false };
  return value.noToken ? null : { kind: "create", checked: false, name: proposal(value, t) };
}

function toPick(value: DesignValue, pick: PickState, t: I18n["t"]): LinkPick | null {
  if (pick.kind === "single") {
    const match = value.matches[0]!;
    return pick.checked ? { key: value.key, tokenId: match.id, acceptModeDifference: match.differsIn !== undefined } : null;
  }
  if (pick.kind === "several") {
    const match = value.matches.find((item) => item.id === pick.tokenId);
    if (!match) return null;
    if (match.differsIn !== undefined && !pick.anyway) return null;
    return { key: value.key, tokenId: match.id, acceptModeDifference: match.differsIn !== undefined };
  }
  return pick.checked ? { key: value.key, createName: pick.name.trim() || proposal(value, t) } : null;
}

const GROUPS: Array<{ kind: DesignKind; key: string }> = [
  { kind: "color", key: "designSystem.group.color" },
  { kind: "text_style", key: "designSystem.group.text_style" },
  { kind: "spacing", key: "designSystem.group.spacing" },
  { kind: "radius", key: "designSystem.group.radius" },
];

interface ValueRowProps {
  value: DesignValue;
  pick: PickState | null;
  onPick: (key: string, pick: PickState) => void;
  review?: { review?: { rule: `VALUE_NOT_LINKED ${string}`; node_id: { value: string }; fingerprint: string }; accepted: boolean };
  onAccept: (key: string) => void;
  onSelectPlace?: (place: DesignPlace) => void;
}

const ValueRow: React.FC<ValueRowProps> = React.memo(({ value, pick, onPick, review, onAccept, onSelectPlace }) => {
  const { t, tCount } = useI18n();
  const fieldId = React.useId();
  const set = (next: PickState) => onPick(value.key, next);
  const differsText = (theme: string) => (theme === "dark" ? t("designSystem.differsDark") : t("designSystem.differsLight"));
  const reasons = [...new Set(value.places.flatMap((place) => (place.left ? [place.left] : [])))];
  return (
    <li data-design-value-key={value.key} tabIndex={-1} className="lh-design-system-row">
      <div className="lh-design-system-head">
        {value.kind === "color" ? <span className="lh-library-swatch" style={{ backgroundColor: value.label }} aria-hidden="true" /> : null}
        <strong>{value.label}</strong>
        <span>{tCount("designSystem.places", value.places.length)}</span>
        {/* The second click of a double click finds the button of the next row under the pointer: it does nothing. */}
        {review?.review && !review.accepted ? (
          <button type="button" data-design-accept className="lh-button lh-button--ghost lh-button--compact" onClick={(event) => { if (event.detail <= 1) onAccept(value.key); }}>
            {t("designSystem.accept")}
          </button>
        ) : null}
      </div>
      {pick?.kind === "single" && value.matches[0] ? (
        <label className="lh-page-choice">
          <input type="checkbox" checked={pick.checked} onChange={(event) => set({ kind: "single", checked: event.target.checked })} />
          <span>{t("designSystem.linkTo", { name: value.matches[0].name })}</span>
        </label>
      ) : null}
      {pick?.kind === "single" && value.matches[0]?.differsIn ? <p>{differsText(value.matches[0].differsIn)}</p> : null}
      {pick?.kind === "several" ? (
        <>
          <label htmlFor={fieldId}>{t("designSystem.chooseVariable")}</label>
          <select
            id={fieldId}
            aria-label={t("designSystem.chooseVariable")}
            value={pick.tokenId}
            onChange={(event) => set({ kind: "several", tokenId: event.target.value, anyway: false })}
          >
            <option value="">{t("designSystem.chooseVariable")}</option>
            {value.matches.map((match) => (
              <option key={match.id} value={match.id}>
                {match.name}
              </option>
            ))}
          </select>
          {value.matches.find((match) => match.id === pick.tokenId)?.differsIn ? (
            <>
              <p>{differsText(value.matches.find((match) => match.id === pick.tokenId)!.differsIn!)}</p>
              <label className="lh-page-choice">
                <input type="checkbox" checked={pick.anyway} onChange={(event) => set({ ...pick, anyway: event.target.checked })} />
                <span>{t("designSystem.linkAnyway")}</span>
              </label>
            </>
          ) : null}
        </>
      ) : null}
      {pick?.kind === "create" ? (
        <>
          <label className="lh-page-choice">
            <input type="checkbox" checked={pick.checked} onChange={(event) => set({ ...pick, checked: event.target.checked })} />
            <span>{t("designSystem.makeVariable")}</span>
          </label>
          {pick.checked ? (
            <>
              <label htmlFor={`${fieldId}-name`}>{t("designSystem.variableName")}</label>
              <input
                id={`${fieldId}-name`}
                className="lh-inspector-input"
                aria-label={t("designSystem.variableName")}
                value={pick.name}
                onChange={(event) => set({ ...pick, name: event.target.value })}
              />
            </>
          ) : null}
        </>
      ) : null}
      {pick === null && linkable(value) && value.noToken ? (
        <p>{t(value.noToken === "line_height" ? "designSystem.needsLineHeight" : "designSystem.refusal.no_value")}</p>
      ) : pick === null ? (
        reasons.length === 1 ? (
          <p>{t(`designSystem.reason.${reasons[0]}` as never)}</p>
        ) : (
          <>
            <p>{t("designSystem.noControlHeading")}</p>
            <ul className="lh-change-list lh-command-list">
              {reasons.map((reason) => (
                <li key={reason}>{t(`designSystem.reason.${reason}` as never)}</li>
              ))}
            </ul>
          </>
        )
      ) : null}
      <details>
        <summary>{t("designSystem.showPlaces")}</summary>
        <GrowingList
          items={value.places}
          label={t("designSystem.showPlaces")}
          more={(count) => t("replaceColor.more", { count })}
          render={(place, index) => (
            <li key={`${place.holderId}/${place.nodeId}/${place.property}/${index}`}>
              {place.where === "layer" && onSelectPlace ? (
                <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={() => onSelectPlace(place)}>
                  {placeLine(place)}
                </button>
              ) : (
                <span>{placeLine(place)}</span>
              )}{" "}
              <span className="lh-change-head">{t(`designSystem.property.${place.property}` as never)}</span>
              {place.left ? <span className="lh-change-blocked">{t(`designSystem.reason.${place.left}` as never)}</span> : null}
            </li>
          )}
        />
      </details>
    </li>
  );
});

/** Ticks, typed names and errors belong to one opening: a closed window holds nothing. */
export const DesignSystemDialog: React.FC<DesignSystemDialogProps> = (props) => (props.open ? <DesignSystemWindow {...props} /> : null);

const DesignSystemWindow: React.FC<DesignSystemDialogProps> = ({
  open,
  document,
  initialKey,
  onCommand,
  onClose,
  onStatus,
  onSelectPlace,
}) => {
  const { t, tCount } = useI18n();
  const [picks, setPicks] = React.useState<Record<string, PickState>>({});
  /** What went wrong, and the row of the value it speaks about. */
  const [error, setError] = React.useState<{ text: string; row?: string } | null>(null);
  const [openedKey, setOpenedKey] = React.useState<string | null>(null);
  const [markedKey, setMarkedKey] = React.useState<string | null>(null);
  // Where the keyboard goes after a value was left as it is, and the groups such a step has emptied.
  const [goOn, setGoOn] = React.useState<{ key: string | null; kind: DesignKind } | null>(null);
  const [emptied, setEmptied] = React.useState<ReadonlySet<DesignKind>>(new Set());
  const listed = React.useRef<DesignValue[]>([]);

  // The values, what is foreign, and the marks that accept a value, from the same document, in one pass.
  const data = React.useMemo(
    () => {
      if (!open) return null;
      const reviewByKey = new Map<string, { review?: { rule: `VALUE_NOT_LINKED ${string}`; node_id: { value: string }; fingerprint: string }; accepted: boolean }>();
      for (const issue of checkDesignValues(document, { revision: document.manifest.revision, snapshotHash: "" })) {
        if (issue.design) reviewByKey.set(issue.design.key, { review: issue.design.review, accepted: issue.design.accepted });
      }
      return { values: designValues(document).values, foreign: foreignValues(document), reviewByKey };
    },
    [open, document],
  );

  // Picks of values that are gone are dropped when the file changes under the open window.
  React.useEffect(() => {
    if (!data) return;
    const alive = new Set(data.values.map((value) => value.key));
    setPicks((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([key]) => alive.has(key)));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [data]);

  // The opened value is focused once per opening, not again when the file changes underneath.
  React.useEffect(() => {
    if (!open) setOpenedKey(null);
    else if (initialKey && openedKey !== initialKey) setOpenedKey(initialKey);
  }, [open, initialKey, openedKey]);
  React.useEffect(() => {
    if (!openedKey) return;
    const row = globalThis.document.querySelector<HTMLElement>(`[data-design-value-key="${CSS.escape(openedKey)}"]`);
    row?.scrollIntoView?.({ block: "center" });
    row?.focus();
  }, [openedKey]);

  // The pressed row is gone: the same button of the next row, or of the row before for the last one, and the
  // heading of a group that has none left. The lists stay where the person had scrolled them.
  React.useEffect(() => {
    if (!goOn) return;
    setGoOn(null);
    const row = goOn.key === null ? null : globalThis.document.querySelector<HTMLElement>(`[data-design-value-key="${CSS.escape(goOn.key)}"]`);
    const target = row?.querySelector<HTMLElement>("[data-design-accept]") ?? row ?? globalThis.document.querySelector<HTMLElement>(`[data-design-group="${goOn.kind}"]`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest" });
  }, [goOn, data]);

  // After a mark is taken back the pressed button is gone: the focus goes to the row that came back.
  React.useEffect(() => {
    if (!markedKey) return;
    setMarkedKey(null);
    const row = globalThis.document.querySelector<HTMLElement>(`[data-design-value-key="${CSS.escape(markedKey)}"]`);
    const target = row ?? globalThis.document.querySelector<HTMLElement>("[data-design-value-key]") ?? globalThis.document.querySelector<HTMLElement>('[data-testid="design-system-accepted-summary"]');
    (target?.querySelector<HTMLElement>("input, select, button") ?? target)?.focus();
  }, [markedKey, data]);

  React.useEffect(() => {
    if (!error?.row) return;
    globalThis.document.querySelector<HTMLElement>(`[data-design-value-key="${CSS.escape(error.row)}"]`)?.scrollIntoView?.({ block: "center" });
  }, [error]);

  const onPick = React.useCallback((key: string, pick: PickState) => {
    setError(null);
    setPicks((current) => ({ ...current, [key]: pick }));
  }, []);

  const accepted = data?.values.filter((value) => data.reviewByKey.get(value.key)?.accepted) ?? [];
  const main = data?.values.filter((value) => !data.reviewByKey.get(value.key)?.accepted) ?? [];
  // A value whose places are all `no_binding` cannot be linked at all; it is noise between values that can.
  const unbindable = main.filter((value) => value.places.length > 0 && value.places.every((place) => place.left === "no_binding"));
  const unbindableKeys = new Set(unbindable.map((value) => value.key));
  const linkableValues = main.filter((value) => !unbindableKeys.has(value.key));
  listed.current = linkableValues;
  // Default picks are cached by value and by which variables hold it, so memoized rows keep their
  // pick object while nothing about them changed.
  const defaultCache = React.useRef(new Map<string, { sig: string; pick: PickState | null }>());
  const pickByKey = React.useMemo(
    () => new Map(linkableValues.map((value) => {
      if (picks[value.key]) return [value.key, picks[value.key]!] as const;
      const sig = JSON.stringify(value.matches);
      const hit = defaultCache.current.get(value.key);
      if (hit && hit.sig === sig) return [value.key, hit.pick] as const;
      const pick = defaultPick(value, t);
      defaultCache.current.set(value.key, { sig, pick });
      return [value.key, pick] as const;
    })),
    [linkableValues, picks], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const pickOf = (value: DesignValue): PickState | null => pickByKey.get(value.key) ?? null;
  // The summary comes from the values already computed for this document, not from a fresh plan:
  // a plan rescans the whole file, and a tick must not pay for it. The plan is computed once, at apply.
  const picked = linkableValues.flatMap((value) => {
    const pick = pickOf(value);
    const linkPick = pick ? toPick(value, pick, t) : null;
    return linkPick ? [{ value, linkPick }] : [];
  });
  const summary = picked.reduce(
    (total, { value, linkPick }) => {
      // A chosen token may get to fewer places than are free: its scopes or a mode keep it from some.
      const linked = value.matches.find((match) => match.id === linkPick.tokenId)?.reach ?? value.places.filter((place) => !place.left).length;
      return { linked: total.linked + linked, left: total.left + value.places.length - linked };
    },
    { linked: 0, left: 0 },
  );

  const accept = React.useCallback((key: string) => {
    const review = data?.reviewByKey.get(key)?.review;
    if (!review) return;
    const batch: CanvasBatch = {
      expected_revision: document.manifest.revision,
      operations: [{
        kind: "SetQualityReview",
        rule: review.rule,
        node_id: review.node_id,
        fingerprint: review.fingerprint,
        actor: MANUAL_REVIEW_ACTOR,
        at: new Date().toISOString(),
      }],
    };
    const group = listed.current.filter((value) => value.kind === listed.current.find((entry) => entry.key === key)?.kind);
    const at = group.findIndex((value) => value.key === key);
    const result = onCommand(batch);
    if (!result.ok) {
      setError({ text: commandErrorText(result.error) });
      return;
    }
    const value = group[at];
    if (!value) return;
    setGoOn({ key: (group[at + 1] ?? group[at - 1])?.key ?? null, kind: value.kind });
    if (group.length === 1) setEmptied((current) => new Set(current).add(value.kind));
  }, [data, document, onCommand]);
  const takeBack = React.useCallback((key: string) => {
    const review = data?.reviewByKey.get(key)?.review;
    if (!review) return;
    const batch: CanvasBatch = {
      expected_revision: document.manifest.revision,
      operations: [{ kind: "ClearQualityReview", rule: review.rule, node_id: review.node_id }],
    };
    const result = onCommand(batch);
    if (!result.ok) setError({ text: commandErrorText(result.error) });
    else setMarkedKey(key);
  }, [data, document, onCommand]);

  const apply = () => {
    setError(null);
    const plan = planLinkValues(document, picked.map((entry) => entry.linkPick));
    if (plan.refused.length > 0) {
      setError({ text: [...new Set(plan.refused.map((entry) => t(`designSystem.refusal.${entry.reason}` as never)))].join(" "), row: plan.refused[0]!.key });
      // What was refused cannot be linked: its tick goes, so the button counts the rest.
      setPicks((current) => {
        const next = { ...current };
        for (const { key } of plan.refused) {
          const value = linkableValues.find((entry) => entry.key === key);
          const pick = value && pickOf(value);
          if (pick) next[key] = pick.kind === "several" ? { ...pick, tokenId: "", anyway: false } : { ...pick, checked: false };
        }
        return next;
      });
    }
    if (plan.operations.length === 0) return;
    const batch: CanvasBatch = { expected_revision: document.manifest.revision, operations: plan.operations };
    // No preview run first: the plan is the preview, and a batch that cannot be applied changes nothing.
    const result = onCommand(batch);
    if (!result.ok) {
      setError({ text: commandErrorText(result.error) });
      return;
    }
    onStatus?.(tCount("designSystem.done", plan.linked));
    if (plan.refused.length === 0) onClose();
  };

  const foreign = data?.foreign;
  const hasForeign = foreign !== undefined && (foreign.fonts.length > 0 || foreign.duplicates.length > 0 || foreign.notReleased.length > 0);
  const placesList = (places: ReadonlyArray<{ holderName: string; nodeName: string }>, label: string) => (
    <GrowingList
      items={places}
      label={label}
      more={(count) => t("replaceColor.more", { count })}
      render={(place, index) => <li key={index}>{placeLine(place)}</li>}
    />
  );

  return (
    <EditorDialog open={open} title={t("designSystem.title")} onClose={onClose} className="lh-editor-dialog--long">
      <div className="lh-command-palette lh-design-system">
        {/* The window takes the keyboard when it opens: without this Escape and Tab stay behind it. */}
        <h2 tabIndex={-1} data-autofocus>{t("designSystem.title")}</h2>
        {document.tokens.length === 0 ? (
          <p role="status">{t("designSystem.noVariables")}</p>
        ) : data && linkableValues.length === 0 && unbindable.length === 0 && !hasForeign && accepted.length === 0 ? (
          <p role="status">{t("designSystem.allLinked")}</p>
        ) : data ? (
          <>
            {linkableValues.length === 0 && (unbindable.length > 0 || accepted.length > 0) ? (
              <p role="status">{t("designSystem.allLinkable")}</p>
            ) : null}
            {GROUPS.map(({ kind, key }) => {
              const values = linkableValues.filter((value) => value.kind === kind);
              if (values.length === 0 && !emptied.has(kind)) return null;
              const index = initialKey ? values.findIndex((value) => value.key === initialKey) : -1;
              return (
                <section key={kind}>
                  <h3 tabIndex={-1} data-design-group={kind}>
                    {t(key as never)} ({values.length})
                  </h3>
                  {values.length === 0 ? null : <GrowingList
                    items={values}
                    label={t(key as never)}
                    more={(count) => t("replaceColor.more", { count })}
                    showFrom={index >= 0 ? index : undefined}
                    render={(value) => (
                      <ValueRow
                        value={value}
                        pick={pickOf(value)}
                        onPick={onPick}
                        review={data.reviewByKey.get(value.key)}
                        onAccept={accept}
                        onSelectPlace={onSelectPlace}
                      />
                    )}
                  />}
                </section>
              );
            })}
            {foreign && foreign.fonts.length > 0 ? (
              <section>
                <h3>
                  {t("designSystem.group.fonts")} ({foreign.fonts.length})
                </h3>
                <GrowingList
                  items={foreign.fonts}
                  label={t("designSystem.group.fonts")}
                  more={(count) => t("replaceColor.more", { count })}
                  render={(font) => (
                    <li key={font.family}>
                      <strong>{font.family}</strong> <span>{tCount("designSystem.places", font.places.length)}</span>
                      <details>
                        <summary>{t("designSystem.showPlaces")}</summary>
                        {placesList(font.places, t("designSystem.showPlaces"))}
                      </details>
                    </li>
                  )}
                />
              </section>
            ) : null}
            {foreign && foreign.duplicates.length > 0 ? (
              <section>
                <h3>
                  {t("designSystem.group.duplicates")} ({foreign.duplicates.length})
                </h3>
                <GrowingList
                  items={foreign.duplicates}
                  label={t("designSystem.group.duplicates")}
                  more={(count) => t("replaceColor.more", { count })}
                  render={(group) => (
                    <li key={group.ids.join("/")}>
                      <strong>{group.names.join(", ")}</strong>
                    </li>
                  )}
                />
              </section>
            ) : null}
            {foreign && foreign.notReleased.length > 0 ? (
              <section>
                <h3>
                  {t("designSystem.group.notReleased")} ({foreign.notReleased.length})
                </h3>
                <GrowingList
                  items={foreign.notReleased}
                  label={t("designSystem.group.notReleased")}
                  more={(count) => t("replaceColor.more", { count })}
                  render={(entry) => (
                    <li key={entry.id}>
                      <strong>{entry.name}</strong> <span>{tCount("designSystem.places", entry.places.length)}</span>
                      <details>
                        <summary>{t("designSystem.showPlaces")}</summary>
                        {placesList(entry.places, t("designSystem.showPlaces"))}
                      </details>
                    </li>
                  )}
                />
              </section>
            ) : null}
            {unbindable.length > 0 ? (
              <details>
                <summary>
                  {t("designSystem.cannotLink")} ({unbindable.length})
                </summary>
                <GrowingList
                  items={unbindable}
                  label={t("designSystem.cannotLink")}
                  more={(count) => t("replaceColor.more", { count })}
                  render={(value) => (
                    <li key={value.key}>
                      <strong>{value.label}</strong> <span>{tCount("designSystem.places", value.places.length)}</span>
                    </li>
                  )}
                />
              </details>
            ) : null}
            {accepted.length > 0 ? (
              <details>
                <summary tabIndex={-1} data-testid="design-system-accepted-summary">
                  {t("designSystem.accepted")} ({accepted.length})
                </summary>
                <ul className="lh-change-list lh-command-list">
                  {accepted.map((value) => (
                    <li key={value.key}>
                      <strong>{value.label}</strong>{" "}
                      <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={() => takeBack(value.key)}>
                        {t("designSystem.takeBack")}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {picked.length > 0 ? (
              <div role="status" className="lh-replace-color-count">
                <p>{tCount("designSystem.willLink", summary.linked)}</p>
                {summary.left > 0 ? <p>{tCount("designSystem.willStay", summary.left)}</p> : null}
              </div>
            ) : null}
          </>
        ) : null}
        <div className="lh-editor-dialog-actions">
          {error ? <p role="alert" className="lh-inspector-status lh-inspector-status--error">{error.text}</p> : null}
          <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={onClose}>
            {t("designSystem.cancel")}
          </button>
          <button type="button" className="lh-button lh-button--primary lh-button--compact" disabled={picked.length === 0 || summary.linked === 0} onClick={apply}>
            {tCount("designSystem.linkPlaces", summary.linked)}
          </button>
        </div>
      </div>
    </EditorDialog>
  );
};
