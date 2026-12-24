import * as React from "react";
import { parseArithmetic } from "../i18n/arithmetic.ts";
import { formatLocaleNumber, parseLocaleNumber, type ParsedNumber } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";
import { LiveEditContext } from "./liveEdit.ts";

/**
 * Shared numeric inspector field (UX08).
 *
 * - Typing keeps a local draft. Enter/blur commit it as ONE transaction (`onCommit`).
 *   Escape restores the committed value; a clean field lets Escape reach the drawer.
 * - ArrowUp/ArrowDown step by `step` (Shift x10, Alt x0.1 when `fractions`). Key-repeat while
 *   the key is held is COALESCED: the displayed value moves on every keydown, one
 *   `onCommit` (one undo step) fires on keyup, blur or Enter. Escape while held cancels.
 * - Dragging the label scrubs the value (pointer capture, 2 px per step). The display and
 *   `onPreview` follow the pointer without writing history; ONE `onCommit` on pointerup.
 *   Escape during a scrub cancels and restores. The scrub handle is never the only way:
 *   typing and arrow keys always work.
 * - Inside the editor both are drawn while they last (LiveEditContext): the picture follows, nothing is stored.
 * - `value === null` means mixed: placeholder, no overwrite on blur without a draft, and
 *   arrows / scrub deliver a relative delta through `onDelta`.
 * - A sum such as `10*4+2` is counted when it is committed (P2-B-02).
 * - Typed values outside min/max are invalid (nothing commits); arrows and scrub clamp.
 */
export type NumberFieldInvalidReason = "invalid" | "ambiguous" | "range";

export interface NumberFieldProps {
  id: string;
  /** Visible label; also the scrub handle. */
  label?: string;
  /** Accessible name when there is no visible label (no scrub handle then). */
  ariaLabel?: string;
  /** Committed value; `null` = mixed across the selection. */
  value: number | null;
  min?: number;
  max?: number;
  step?: number;
  /** Whether Alt (x0.1) and non-integer typing are allowed. Default true. */
  fractions?: boolean;
  /** Reject non-integer typed values and always step/scrub in whole numbers. */
  integer?: boolean;
  disabled?: boolean;
  /** Locked or inherited: shown, focusable, not editable. */
  readOnly?: boolean;
  /** Screen-reader explanation for locked/inherited/mixed state. */
  description?: string;
  mixedPlaceholder?: string;
  invalid?: boolean;
  describedBy?: string;
  title?: string;
  className?: string;
  /** Extra attributes for the input, e.g. data-geometry-field. */
  data?: Record<string, string>;
  /** Returns false when the edit was rejected (the field then stays invalid). */
  onCommit: (value: number) => boolean | void;
  /** Relative step for mixed values. */
  onDelta?: (delta: number) => boolean | void;
  /** What the picture shows while something else changes the value: a drag on the canvas. null: the layers differ. */
  live?: number | null;
  /** Live scrub value without history; `null` when the scrub ends or is cancelled. */
  onPreview?: (value: number | null) => void;
  onInvalid?: (reason: NumberFieldInvalidReason) => void;
  onRevert?: () => void;
  /** Override locale parsing/formatting (Surface fields accept both decimal marks). */
  parse?: (raw: string) => ParsedNumber;
  format?: (value: number) => string;
}

const PX_PER_STEP = 2;
const SCRUB_THRESHOLD_PX = 3;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

function multiplierOf(
  event: { shiftKey: boolean; altKey: boolean },
  fractions: boolean,
): number {
  if (event.shiftKey && !event.altKey) return 10;
  if (event.altKey && !event.shiftKey && fractions) return 0.1;
  return 1;
}

interface HoldState {
  /** null = mixed (delta mode). */
  base: number | null;
  current: number;
  delta: number;
}

interface ScrubState {
  pointerId: number;
  lastX: number;
  start: number | null;
  acc: number;
  quantised: number;
  moved: boolean;
  current: number | null;
  delta: number;
}

export const NumberField: React.FC<NumberFieldProps> = ({
  id,
  label,
  ariaLabel,
  value,
  min,
  max,
  step = 1,
  fractions = true,
  integer = false,
  disabled,
  readOnly,
  description,
  mixedPlaceholder,
  invalid: invalidProp,
  describedBy,
  title,
  className = "lh-inspector-input",
  data,
  onCommit,
  onDelta,
  live: liveValue,
  onPreview,
  onInvalid,
  onRevert,
  parse: parseProp,
  format: formatProp,
}) => {
  const { locale, t } = useI18n();
  const live = React.useContext(LiveEditContext);
  const parseText = React.useCallback(
    (raw: string): ParsedNumber => parseArithmetic(raw, parseProp ?? ((text) => parseLocaleNumber(text, locale))),
    [parseProp, locale],
  );
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [draft, setDraft] = React.useState<string | null>(null);
  const [invalid, setInvalid] = React.useState(false);
  const [holdDisplay, setHoldDisplay] = React.useState<string | null>(null);
  const [scrubDisplay, setScrubDisplay] = React.useState<string | null>(null);
  const [scrubbing, setScrubbing] = React.useState(false);
  const holdRef = React.useRef<HoldState | null>(null);
  const scrubRef = React.useRef<ScrubState | null>(null);
  const labelRef = React.useRef<HTMLLabelElement>(null);
  const mixed = value === null;
  const editable = !disabled && !readOnly;
  const effectiveFractions = fractions && !integer;

  const format = React.useCallback(
    (n: number) => (formatProp ? formatProp(n) : formatLocaleNumber(n, locale)),
    [formatProp, locale],
  );
  const committedText = value === null ? "" : format(value);

  // External change of the committed value (commit, undo, other selection) ends any draft.
  React.useEffect(() => {
    setDraft(null);
    setInvalid(false);
  }, [value]);

  const clamp = React.useCallback(
    (n: number) => {
      let next = n;
      if (min !== undefined) next = Math.max(min, next);
      if (max !== undefined) next = Math.min(max, next);
      return next;
    },
    [min, max],
  );

  const reportRange = () => onInvalid?.("range");

  const commitDraft = (): void => {
    if (draft === null) return;
    if (draft === committedText) {
      setDraft(null);
      setInvalid(false);
      return;
    }
    const parsed = parseText(draft);
    if (!parsed.ok) {
      setInvalid(true);
      onInvalid?.(parsed.reason);
      return;
    }
    const next = parsed.value;
    if (integer && !Number.isInteger(next)) {
      setInvalid(true);
      onInvalid?.("invalid");
      return;
    }
    if ((min !== undefined && next < min) || (max !== undefined && next > max)) {
      setInvalid(true);
      reportRange();
      return;
    }
    if (next === value) {
      setDraft(null);
      setInvalid(false);
      return;
    }
    if (onCommit(next) === false) {
      setInvalid(true);
      return;
    }
    setDraft(null);
    setInvalid(false);
  };

  const flushHold = (): void => {
    const hold = holdRef.current;
    if (!hold) return;
    holdRef.current = null;
    setHoldDisplay(null);
    live?.end();
    if (hold.base === null) {
      if (hold.delta !== 0 && onDelta?.(hold.delta) === false) setInvalid(true);
      return;
    }
    if (hold.current === value) {
      setDraft(null);
      return;
    }
    if (onCommit(hold.current) === false) {
      setDraft(format(hold.current));
      setInvalid(true);
      return;
    }
    setDraft(null);
    setInvalid(false);
  };

  const cancelHold = (): boolean => {
    if (!holdRef.current) return false;
    live?.end();
    holdRef.current = null;
    setHoldDisplay(null);
    return true;
  };

  const startHold = (): HoldState | null => {
    if (draft !== null && draft !== committedText) {
      const parsed = parseText(draft);
      if (!parsed.ok) {
        setInvalid(true);
        onInvalid?.(parsed.reason);
        return null;
      }
      return { base: parsed.value, current: parsed.value, delta: 0 };
    }
    if (value === null) return { base: null, current: 0, delta: 0 };
    return { base: value, current: value, delta: 0 };
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const composing = event.nativeEvent.isComposing || event.keyCode === 229;
    if (composing) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (!editable || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const hold = holdRef.current ?? startHold();
      if (!hold) return;
      holdRef.current = hold;
      const amount = (event.key === "ArrowUp" ? 1 : -1) * step * multiplierOf(event, effectiveFractions);
      if (hold.base === null) {
        if (!onDelta) {
          holdRef.current = null;
          return;
        }
        hold.delta = round6(hold.delta + amount);
        setHoldDisplay("");
        live?.show(() => onDelta(hold.delta));
      } else {
        hold.current = clamp(round6(hold.current + amount));
        setHoldDisplay(format(hold.current));
        live?.show(() => onCommit(hold.current));
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (holdRef.current) flushHold();
      else commitDraft();
      return;
    }
    if (event.key === "Escape") {
      if (cancelHold()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (draft !== null && draft !== committedText) {
        event.preventDefault();
        event.stopPropagation();
        setDraft(null);
        setInvalid(false);
        onRevert?.();
        return;
      }
      if (invalid) {
        setDraft(null);
        setInvalid(false);
      }
    }
  };

  const handleKeyUp = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") flushHold();
  };

  // ---- scrub ----------------------------------------------------------------------------
  const finishScrub = (commit: boolean): void => {
    const scrub = scrubRef.current;
    scrubRef.current = null;
    setScrubbing(false);
    setScrubDisplay(null);
    if (!scrub) return;
    try {
      labelRef.current?.releasePointerCapture(scrub.pointerId);
    } catch {
      // Not captured or unsupported in this environment.
    }
    if (!scrub.moved) {
      inputRef.current?.focus();
      return;
    }
    onPreview?.(null);
    live?.end();
    if (!commit) {
      onRevert?.();
      return;
    }
    if (scrub.start === null) {
      if (scrub.delta !== 0) onDelta?.(scrub.delta);
      return;
    }
    if (scrub.current !== null && scrub.current !== scrub.start) {
      if (onCommit(scrub.current) === false) setInvalid(true);
    }
  };

  React.useEffect(() => {
    if (!scrubbing) return;
    // Capture phase on document so the drawer's own Escape handler never sees this key.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finishScrub(false);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrubbing]);

  const handlePointerDown = (event: React.PointerEvent<HTMLLabelElement>) => {
    if (event.button !== 0 || !editable) return;
    if (value === null && !onDelta) return;
    if (draft !== null && draft !== committedText) {
      const parsed = parseText(draft);
      if (!parsed.ok) return;
    }
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // jsdom and some browsers: scrub still works through bubbling pointer events.
    }
    const start =
      value === null
        ? null
        : draft !== null && draft !== committedText
          ? (() => {
              const parsed = parseText(draft);
              return parsed.ok ? parsed.value : value;
            })()
          : value;
    scrubRef.current = {
      pointerId: event.pointerId,
      lastX: event.clientX,
      start,
      acc: 0,
      quantised: 0,
      moved: false,
      current: start,
      delta: 0,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLLabelElement>) => {
    const scrub = scrubRef.current;
    if (!scrub || scrub.pointerId !== event.pointerId) return;
    if (!scrub.moved) {
      if (Math.abs(event.clientX - scrub.lastX) < SCRUB_THRESHOLD_PX) return;
      scrub.moved = true;
      setScrubbing(true);
      setDraft(null);
    }
    const mult = multiplierOf(event, effectiveFractions);
    const quant = integer ? Math.max(1, step * mult) : step * mult;
    scrub.acc += ((event.clientX - scrub.lastX) / PX_PER_STEP) * step * mult;
    scrub.lastX = event.clientX;
    const steps = Math.round(scrub.acc / quant);
    const moved = round6(steps * quant);
    if (scrub.start === null) {
      scrub.delta = moved;
      setScrubDisplay("");
      live?.show(() => onDelta?.(moved));
      return;
    }
    const next = clamp(round6(scrub.start + moved));
    scrub.current = next;
    setScrubDisplay(format(next));
    onPreview?.(next);
    live?.show(() => onCommit(next));
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLLabelElement>) => {
    const scrub = scrubRef.current;
    if (!scrub || scrub.pointerId !== event.pointerId) return;
    finishScrub(true);
  };

  const handlePointerCancel = (event: React.PointerEvent<HTMLLabelElement>) => {
    const scrub = scrubRef.current;
    if (!scrub || scrub.pointerId !== event.pointerId) return;
    finishScrub(false);
  };

  // ---- render ---------------------------------------------------------------------------
  const pictureText = liveValue === undefined ? committedText : liveValue === null ? "" : format(liveValue);
  const shown = scrubDisplay ?? holdDisplay ?? draft ?? pictureText;
  const showDelta =
    mixed && (scrubbing || holdDisplay !== null)
      ? (scrubRef.current?.delta ?? holdRef.current?.delta ?? 0)
      : null;
  const placeholder =
    showDelta !== null && showDelta !== 0
      ? t("number.mixedDelta", { delta: `${showDelta > 0 ? "+" : ""}${format(showDelta)}` })
      : mixed
        ? mixedPlaceholder
        : undefined;
  const descId = `${id}-desc`;
  const describedByAll = [describedBy, description ? descId : null]
    .filter((part): part is string => Boolean(part))
    .join(" ");
  const showInvalid = invalidProp || invalid;
  return (
    <>
      {label !== undefined ? (
        <label
          ref={labelRef}
          htmlFor={id}
          className={editable ? "lh-number-label lh-number-scrub" : "lh-number-label"}
          title={editable ? t("number.scrubHint") : undefined}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
        >
          {label}
        </label>
      ) : null}
      <input
        {...data}
        ref={inputRef}
        id={id}
        className={className}
        type="text"
        role="spinbutton"
        inputMode="decimal"
        dir="ltr"
        autoComplete="off"
        aria-label={label === undefined ? ariaLabel : undefined}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value ?? undefined}
        aria-valuetext={mixed ? mixedPlaceholder : undefined}
        aria-invalid={showInvalid ? true : undefined}
        aria-readonly={readOnly || undefined}
        aria-describedby={describedByAll.length > 0 ? describedByAll : undefined}
        data-mixed={mixed ? "true" : "false"}
        data-idle={draft === null && holdDisplay === null ? "" : undefined}
        placeholder={placeholder}
        title={title}
        value={shown}
        readOnly={readOnly || disabled}
        disabled={disabled}
        aria-disabled={disabled || undefined}
        onChange={(event) => {
          if (!editable) return;
          setDraft(event.currentTarget.value);
          setInvalid(false);
        }}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onBlur={() => {
          if (holdRef.current) flushHold();
          commitDraft();
        }}
      />
      {description ? (
        <span id={descId} className="lh-sr-only">
          {description}
        </span>
      ) : null}
    </>
  );
};
