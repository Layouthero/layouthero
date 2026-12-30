// E075: the code of one frame, editable. A valid text shows on the canvas while it is typed; "Apply" is one undo
// step. Nothing here is run or fetched: the text is read by parse.ts and becomes the document's own commands.
import * as React from "react";
import { X } from "lucide-react";
import type { ApplyResult, CommandResult, Document, Operation } from "@layouthero/core";
import { Button } from "../../components/Button.tsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Fieldset } from "../../components/Fieldset.tsx";
import { keepTab } from "../../components/tabStops.ts";
import { useSaid } from "../../components/saidAt.ts";
import { useStateOf } from "../../components/useStateOf.ts";
import { copyText } from "../../export/copyText.ts";
import { commandErrorText } from "../../i18n/commandErrors.ts";
import { useI18n, type MessageKey } from "../../i18n/index.ts";
import { layerLabel, layerWord } from "../../i18n/shownName.ts";
import type { CodeText, Finding } from "./changes.ts";
import { keepDraft, keptDraft, type Draft } from "./context.ts";
import { codeOfFrame, type FrameCode } from "./generate.ts";
import type { Plan } from "./operations.ts";
import { reviewEdit, type Review } from "./review.ts";

/** How long the typing rests before the text is read again for the canvas. */
const PAUSE_MS = 120;
/** As many names of a kind as the neighbouring lists show; then a count. */
const LINES = 8;
const PARTS = ["html", "css"] as const;
type Part = (typeof PARTS)[number];

export interface CodeEditorProps {
  document: Document;
  frameId: string;
  /** No room beside the canvas: the editor takes the whole screen. */
  full: boolean;
  /** The document as the text would leave it, for the canvas; null: the stored one. */
  onPreview: (document: Document | null) => void;
  onApply: (batch: { expected_revision: number; operations: Operation[] }) => CommandResult<ApplyResult>;
  onClose: () => void;
}

const NOTHING: Draft = { base: null, text: null, choices: {} };
const projectOf = (document: Document): string => document.manifest.document_id.value;

type Said = { text: string; error?: boolean; left?: string[] } | null;

export function CodeEditor({ document: design, frameId, full, onPreview, onApply, onClose }: CodeEditorProps) {
  const { t } = useI18n();
  const project = projectOf(design);
  const [draft, setDraft] = useStateOf<Draft>(frameId, keptDraft(project, frameId) ?? NOTHING);
  React.useEffect(() => keepDraft(project, frameId, draft.text ? draft : null), [draft, frameId, project]);
  const close = () => {
    keepDraft(project, frameId, null);
    onClose();
  };
  const now = React.useMemo(() => codeOfFrame(design, frameId), [design, frameId]);
  const base = draft.base ?? (now.ok ? now.code : null);
  const text: CodeText | null = draft.text ?? (base ? { html: base.html, css: base.css } : null);
  const found = React.useMemo(
    () => design.manifest.pages.flatMap((page) => page.nodes).find((node) => node.id.value === frameId)?.name ?? null,
    [design, frameId],
  );
  // A deleted frame is still named by what it was called.
  const lastName = React.useRef("");
  if (found !== null) lastName.current = found;
  const name = found ?? lastName.current;

  const [part, setPart] = useStateOf<Part>(frameId, "html");
  const [reviewed, setReviewed] = useStateOf<Review | null>(frameId, null);
  // "Applied" is untrue once the design is undone or edited again.
  const [said, setSaid] = useSaid<Said>(null, null, design.manifest.revision);
  const [ask, setAsk] = useStateOf<null | "discard" | { document: Document; plan: Plan }>(frameId, null);
  /** On a whole screen, "Preview" puts the editor away to a bar so that the canvas is seen. */
  const [peeking, setPeeking] = useStateOf(frameId, false);

  const preview = React.useRef(onPreview);
  preview.current = onPreview;
  React.useEffect(() => () => preview.current(null), []);
  React.useEffect(() => {
    if (!draft.text || !draft.base) {
      setReviewed(null);
      preview.current(null);
      return undefined;
    }
    const { base: from, text: edited, choices } = draft as Draft & { base: FrameCode; text: CodeText };
    const timer = window.setTimeout(() => {
      const review = reviewEdit(design, from, edited, choices);
      setReviewed(review);
      preview.current(review.ok && review.plan.operations.length > 0 ? review.plan.document : null);
    }, PAUSE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [design, draft]);

  const write = (value: string) => {
    if (!base || !text) return;
    const edited = { ...text, [part]: value };
    setSaid(null);
    setDraft(edited.html === base.html && edited.css === base.css ? NOTHING : { base, text: edited, choices: draft.choices });
  };

  const copy = async () => {
    if (!draft.text) return;
    const ok = await copyText(`${draft.text.html}\n\n${draft.text.css}`);
    setSaid(ok ? { text: t("codeEdit.copied") } : { text: t("codeEdit.copyFailed"), error: true }, design.manifest.revision);
  };

  const changed = draft.text !== null;
  const leave = () => (changed ? setAsk("discard") : close());

  const commit = (plan: Plan) => {
    setAsk(null);
    const result = onApply({ expected_revision: design.manifest.revision, operations: plan.operations });
    if (!result.ok) return setSaid({ text: commandErrorText(result.error), error: true }, design.manifest.revision);
    const left = plan.findings.map(line);
    setDraft(NOTHING);
    setReviewed(null);
    setPeeking(false);
    setSaid({ text: t(left.length > 0 ? "codeEdit.appliedLeft" : "codeEdit.applied"), left }, result.value.revision);
    setApplied((count) => count + 1);
  };
  const apply = () => {
    if (!draft.base || !draft.text) return;
    const review = reviewEdit(design, draft.base, draft.text, draft.choices);
    setReviewed(review);
    if (!review.ok) return;
    if (review.unchosen > 0) return setSaid({ text: t("codeEdit.choose"), error: true }, design.manifest.revision);
    const { plan } = review;
    if (plan.operations.length === 0) return setSaid({ text: t("codeEdit.nothing") }, design.manifest.revision);
    if (plan.removed.length + plan.detached.length + plan.styles.length + plan.links.length > 0) return setAsk({ document: design, plan });
    commit(plan);
  };

  const message = (finding: Finding): string =>
    finding.code === "refused" && finding.error
      ? commandErrorText(finding.error)
      : t(`codeEdit.finding.${finding.code}` as MessageKey, { property: finding.property ?? "" });
  function line(finding: Finding): string {
    return t("codeEdit.findingAt", { part: finding.part.toUpperCase(), line: finding.line, message: message(finding) });
  }

  const area = React.useRef<HTMLTextAreaElement>(null);
  const gutter = React.useRef<HTMLPreElement>(null);
  const goTo = React.useRef<Finding | null>(null);
  const [asked, setAsked] = React.useState(0);
  React.useEffect(() => {
    const finding = goTo.current;
    const field = area.current;
    if (!finding || !field || finding.part !== part) return;
    goTo.current = null;
    const lines = field.value.split("\n");
    const before = lines.slice(0, finding.line - 1).reduce((sum, item) => sum + item.length + 1, 0);
    const written = lines[finding.line - 1] ?? "";
    const start = before + Math.min(Math.max(finding.column - 1, 0), written.length);
    field.focus();
    field.setSelectionRange(start, before + written.length);
    const height = parseFloat(window.getComputedStyle(field).lineHeight) || 20;
    field.scrollTop = Math.max(0, (finding.line - 3) * height);
    if (gutter.current) gutter.current.scrollTop = field.scrollTop;
  }, [asked, part]);

  // Tab writes spaces only once Enter has been pressed in the field; Shift+Tab always leaves it.
  const indents = React.useRef(false);
  const onFieldKey = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter") indents.current = true;
    if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || !indents.current) return;
    event.preventDefault();
    const field = event.currentTarget;
    // The browser's own insertion keeps the field's undo; where there is none, the text is written by hand.
    if (window.document.execCommand?.("insertText", false, "  ")) return;
    field.setRangeText("  ", field.selectionStart, field.selectionEnd, "end");
    write(field.value);
  };

  const panel = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const opener = window.document.activeElement;
    if (!full) area.current?.focus({ preventScroll: true });
    else panel.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
    // Once, when the editor opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tabs = React.useRef<Partial<Record<Part, HTMLButtonElement | null>>>({});
  // After applying, "Apply" is disabled and would drop the keyboard to the page. A tab, not the field: there the next
  // undo would be the field's and not the design's. It runs after the list shown before applying has given focus back.
  const [applied, setApplied] = React.useState(0);
  React.useEffect(() => {
    if (applied > 0) tabs.current[part]?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied]);
  const id = React.useId();
  const title = t(found === null ? "codeEdit.titleGone" : "codeEdit.title", { name });
  const value = text?.[part] ?? "";
  const lineCount = value.split("\n").length;
  const findings = changed && reviewed?.ok ? reviewed.plan.findings : [];
  const clashing = changed && reviewed?.ok ? reviewed.clashes : [];
  const gone = now.ok ? null : now.reason;
  const undecided = changed && reviewed?.ok ? reviewed.unchosen > 0 : false;

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    // The windows that ask have keys of their own, and React lets theirs rise to here.
    if (ask === "discard" || asking || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      leave();
    } else if (full && !peeking && panel.current) keepTab(event.nativeEvent, panel.current);
  };

  const capped = (items: string[]) => (
    <ul>
      {items.slice(0, LINES).map((item, index) => <li key={index}>{item}</li>)}
      {items.length > LINES ? <li>{t("codeEdit.more", { count: items.length - LINES })}</li> : null}
    </ul>
  );
  const group = (heading: MessageKey, items: string[]) =>
    items.length === 0 ? null : (
      <>
        <h3>{t(heading)}</h3>
        {capped(items)}
      </>
    );
  // A list made for another state of the design is not agreed to.
  const asking = ask && ask !== "discard" && ask.document === design ? ask.plan : null;

  const actions = (
    <div className="lh-code-editor-actions">
      {peeking ? (
        <Button type="button" variant="ghost" onClick={() => setPeeking(false)}>{t("codeEdit.back")}</Button>
      ) : (
        <>
          <Button type="button" variant="ghost" onClick={leave}>{t("codeEdit.discard")}</Button>
          {gone && changed ? <Button type="button" variant="ghost" onClick={() => void copy()}>{t("codeEdit.copy")}</Button> : null}
          {full && !gone ? <Button type="button" variant="ghost" onClick={() => setPeeking(true)}>{t("codeEdit.preview")}</Button> : null}
        </>
      )}
      <Button type="button" variant="primary" disabled={!changed || Boolean(gone) || undecided} aria-describedby={undecided ? `${id}-choose` : undefined} onClick={apply}>{t("codeEdit.apply")}</Button>
    </div>
  );

  return (
    <section
      ref={panel}
      className="lh-code-editor"
      data-full={full || undefined}
      data-peek={peeking || undefined}
      role={full && !peeking ? "dialog" : "region"}
      aria-modal={full && !peeking ? true : undefined}
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="lh-code-editor-head" hidden={peeking}>
        <h2 id={`${id}-title`}>{title}</h2>
        <button type="button" className="lh-icon-btn" aria-label={t("codeEdit.close")} onClick={leave}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      {gone ? <p className="lh-code-editor-note" role="alert">{t(`codeEdit.reason.${gone}`)}{changed ? ` ${t("codeEdit.goneKept")}` : ""}</p> : null}
      {text && !peeking ? (
        <>
          <div
            className="lh-code-editor-tabs"
            role="tablist"
            aria-label={t("codeEdit.tabs")}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
              event.preventDefault();
              const next = part === "html" ? "css" : "html";
              setPart(next);
              tabs.current[next]?.focus();
            }}
          >
            {PARTS.map((item) => (
              <button
                key={item}
                ref={(element) => {
                  tabs.current[item] = element;
                }}
                type="button"
                role="tab"
                id={`${id}-${item}`}
                aria-selected={part === item}
                aria-controls={`${id}-field`}
                tabIndex={part === item ? 0 : -1}
                onClick={() => setPart(item)}
              >
                {item.toUpperCase()}
              </button>
            ))}
          </div>
          <div id={`${id}-field`} className="lh-code-editor-field" role="tabpanel" aria-labelledby={`${id}-${part}`}>
            <pre ref={gutter} className="lh-code-editor-gutter" aria-hidden="true">{Array.from({ length: lineCount }, (_, index) => index + 1).join("\n")}</pre>
            <textarea
              key={part}
              ref={area}
              value={value}
              wrap="off"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              aria-label={t("codeEdit.field", { part: part.toUpperCase(), name })}
              aria-describedby={`${id}-hint`}
              onChange={(event) => write(event.target.value)}
              onKeyDown={onFieldKey}
              onFocus={() => {
                indents.current = false;
              }}
              onScroll={(event) => {
                if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop;
              }}
            />
          </div>
          <p id={`${id}-hint`} className="lh-code-editor-note">{t("codeEdit.hint")}</p>
        </>
      ) : null}
      <div className="lh-code-editor-report" hidden={peeking}>
        {clashing.length > 0 ? <h3>{t("codeEdit.clashes")}</h3> : null}
        {clashing.map((clash) => {
          const what = clash.mine.kind === "style" ? clash.mine.property : t("codeEdit.text");
          const shown = (side: typeof clash.mine) => (side.to === null ? t("codeEdit.unset") : Array.isArray(side.to) ? side.to.join(" ") : side.to);
          return (
            <Fieldset key={clash.id}>
              <legend>{`${layerLabel(clash.layer)}: ${what}`}</legend>
              {(["mine", "theirs"] as const).map((side) => (
                <label key={side}>
                  <input
                    type="radio"
                    name={`${id}-${clash.id}`}
                    checked={draft.choices[clash.id] === side}
                    onChange={() => {
                      const choices = { ...draft.choices, [clash.id]: side };
                      setSaid(null);
                      setDraft({ ...draft, choices });
                      // At once: "Apply" must not wait for the pause after typing.
                      if (draft.base && draft.text) setReviewed(reviewEdit(design, draft.base, draft.text, choices));
                    }}
                  />
                  <span>{t(side === "mine" ? "codeEdit.clashMine" : "codeEdit.clashTheirs", { value: shown(clash[side]) })}</span>
                </label>
              ))}
            </Fieldset>
          );
        })}
        {undecided ? <p id={`${id}-choose`} className="lh-code-editor-note">{t("codeEdit.choose")}</p> : null}
        {findings.length > 0 ? (
          <>
            <h3>{t("codeEdit.findings", { count: findings.length })}</h3>
            <ul className="lh-code-editor-findings">
              {findings.map((finding, index) => (
                <li key={index}>
                  <button
                    type="button"
                    onClick={() => {
                      goTo.current = finding;
                      setPart(finding.part);
                      setAsked((count) => count + 1);
                    }}
                  >
                    {line(finding)}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
      <div className="lh-code-editor-said" data-error={said?.error || undefined} role="status">
        {said?.text}
        {said?.left?.length ? <div data-testid="code-left-out">{capped(said.left)}</div> : null}
      </div>
      {actions}
      <ConfirmDialog
        open={ask === "discard"}
        onClose={() => setAsk(null)}
        title={t("codeEdit.discardTitle")}
        tone="danger"
        actions={
          <>
            <Button type="button" variant="ghost" data-autofocus onClick={() => setAsk(null)}>{t("codeEdit.keep")}</Button>
            <Button type="button" variant="danger" onClick={close}>{t("codeEdit.discard")}</Button>
          </>
        }
      >
        <p>{t("codeEdit.discardBody")}</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(asking)}
        onClose={() => setAsk(null)}
        title={t("codeEdit.confirmTitle")}
        actions={
          <>
            <Button type="button" variant="ghost" data-autofocus onClick={() => setAsk(null)}>{t("codeEdit.keep")}</Button>
            <Button type="button" variant="primary" onClick={() => asking && commit(asking)}>{t("codeEdit.apply")}</Button>
          </>
        }
      >
        {asking ? (
          <div className="lh-code-editor-goes">
            {group("codeEdit.removed", asking.removed.map((item) => layerWord(item.name)))}
            {group("codeEdit.detached", asking.detached.map((item) => `${layerWord(item.layer)}: ${layerWord(item.name)}`))}
            {group("codeEdit.styles", asking.styles)}
            {group("codeEdit.links", asking.links.map((item) => t("codeEdit.link", { from: layerWord(item.from), to: layerWord(item.to) })))}
          </div>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
