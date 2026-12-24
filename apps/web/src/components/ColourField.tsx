import * as React from "react";
import { createPortal } from "react-dom";
import { Pipette } from "lucide-react";
import type { Document, Rgba } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { coloursOf, fromHsv, hexOf, parseColour, sameColour, toHsv, type Hsv, type UsedColour } from "./colour.ts";
import { LiveEditContext } from "./liveEdit.ts";
import { NumberField } from "./NumberField.tsx";
import { canPickFromCanvas, pickFromCanvas } from "./pickFromCanvas.ts";
import { keepTab } from "./tabStops.ts";

/** The document whose colours the picker offers. */
export const ColourSourceContext = React.createContext<Document | null>(null);

interface EyeDropperApi {
  open: () => Promise<{ sRGBHex: string }>;
}
const eyeDropper = (): (new () => EyeDropperApi) | undefined => (window as unknown as { EyeDropper?: new () => EyeDropperApi }).EyeDropper;

export interface ColourFieldProps {
  id?: string;
  /** Accessible name of the code when no visible label points at `id`. */
  ariaLabel?: string;
  /** Names the field in the button and in the picker. */
  name: string;
  /** null: there is no single colour, for example no fill or a mixed selection. */
  value: Rgba | null;
  /** Shown in the field when `value` is null. */
  placeholder?: string;
  /** `value` is null because the layers have different colours, not because there is none. */
  mixed?: boolean;
  /** Gives the field an opacity in percent with this name; without it the opacity is kept as it is. */
  alphaLabel?: string;
  /** The opacity of the colour is part of the code (#E5484D80) and of the picker, for a row that has its own opacity. */
  alphaInCode?: boolean;
  disabled?: boolean;
  onChange: (colour: Rgba) => void;
  /** For a form that is sent as a whole: it owns what is typed, letter by letter, and says itself what is wrong. */
  text?: string;
  onText?: (text: string) => void;
}

/**
 * A colour: a swatch that opens the picker, the code that can be typed or pasted, and the opacity. While a slider is
 * dragged the picture follows; letting it go is one edit and one undo step.
 */
export const ColourField: React.FC<ColourFieldProps> = ({ id, ariaLabel, name, value, placeholder, mixed, alphaLabel, alphaInCode = false, disabled, onChange, text, onText }) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<string | null>(null);
  const [invalid, setInvalid] = React.useState(false);
  /** The colour under a slider that is held; it is not stored yet. */
  const [held, setHeld] = React.useState<Rgba | null>(null);
  const alphaId = React.useId();
  const errorId = React.useId();
  const swatch = React.useRef<HTMLButtonElement>(null);
  const codeOf = (colour: Rgba): string => (alphaInCode && colour.a < 255 ? `${hexOf(colour)}${colour.a.toString(16).padStart(2, "0").toUpperCase()}` : hexOf(colour));
  const code = value ? codeOf(value) : "";
  const seen = held ?? value;
  const written = held ? codeOf(held) : (text ?? draft ?? code);
  React.useEffect(() => {
    setDraft(null);
    setInvalid(false);
  }, [code]);
  React.useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const commitCode = () => {
    if (onText) return;
    if (draft === null || draft.trim() === "" || draft === code) {
      setDraft(null);
      setInvalid(false);
      return;
    }
    const next = parseColour(draft, value?.a ?? 255);
    setInvalid(!next);
    if (!next) return;
    setDraft(null);
    if (!sameColour(next, value)) onChange(next);
  };

  return (
    <span className="lh-colour">
      <button
        ref={swatch}
        type="button"
        className="lh-colour-swatch"
        data-empty={seen === null ? (mixed ? "mixed" : "") : undefined}
        aria-label={t("colour.open", { name })}
        title={t("colour.open", { name })}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((now) => !now)}
      >
        {seen ? <span style={{ background: cssOf(seen) }} /> : null}
      </button>
      <input
        id={id}
        className="lh-inspector-input lh-colour-code"
        type="text"
        spellCheck={false}
        autoComplete="off"
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        placeholder={placeholder ?? t("colour.none")}
        value={written}
        dir={written ? "ltr" : undefined}
        data-idle={onText === undefined && draft === null ? "" : undefined}
        disabled={disabled}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => (onText ?? setDraft)(event.currentTarget.value)}
        onBlur={commitCode}
        onKeyDown={(event) => {
          if (onText) return;
          if (event.key === "Enter") {
            event.preventDefault();
            commitCode();
          } else if (event.key === "Escape" && (draft !== null || invalid)) {
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
            setInvalid(false);
          }
        }}
      />
      {alphaLabel && value ? (
        <span className="lh-colour-opacity" data-unit="%" dir="ltr">
          <NumberField
            id={alphaId}
            ariaLabel={alphaLabel}
            className="lh-inspector-input lh-surface-number"
            min={0}
            max={100}
            integer
            value={Math.round((value.a / 255) * 100)}
            disabled={disabled}
            onCommit={(percent) => onChange({ ...value, a: Math.round((percent / 100) * 255) })}
          />
        </span>
      ) : null}
      {invalid ? (
        <span id={errorId} className="lh-colour-error" role="alert">
          {t("colour.invalid")}
        </span>
      ) : null}
      {open ? (
        <ColourPicker
          name={name}
          value={value}
          withAlpha={alphaInCode || alphaLabel !== undefined}
          anchor={swatch}
          onChange={onChange}
          onHold={setHeld}
          onClose={(back) => {
            setOpen(false);
            if (back) swatch.current?.focus();
          }}
        />
      ) : null}
    </span>
  );
};

function cssOf({ r, g, b, a }: Rgba): string {
  return `rgb(${r} ${g} ${b} / ${a / 255})`;
}

const WIDTH = 248;
const GAP = 8;

const ColourPicker: React.FC<{
  name: string;
  value: Rgba | null;
  withAlpha: boolean;
  anchor: React.RefObject<HTMLButtonElement | null>;
  onChange: (colour: Rgba) => void;
  onHold: (colour: Rgba | null) => void;
  onClose: (focusBack: boolean) => void;
}> = ({ name, value, withAlpha, anchor, onChange, onHold, onClose }) => {
  const { t } = useI18n();
  const source = React.useContext(ColourSourceContext);
  const live = React.useContext(LiveEditContext);
  const pop = React.useRef<HTMLDivElement>(null);
  const start = value ?? { r: 217, g: 217, b: 227, a: 255 };
  const [shown, setShown] = React.useState<{ hsv: Hsv; a: number }>(() => ({ hsv: toHsv(start), a: start.a }));
  /** What this picker set last: grey has no hue and black no saturation, so they are kept here. */
  const sent = React.useRef<Rgba | null>(value);
  const dragging = React.useRef(false);
  const colour = fromHsv(shown.hsv, shown.a);
  const lists = React.useMemo(() => (source ? coloursOf(source) : { tokens: [], used: [] }), [source]);

  React.useEffect(() => {
    if (dragging.current || sameColour(value, sent.current)) return;
    sent.current = value;
    if (value) setShown({ hsv: toHsv(value), a: value.a });
  }, [value]);

  // Beside the panel it was opened from, over the canvas; under the swatch where the panel has the whole width.
  const [at, setAt] = React.useState<{ left: number; top: number } | null>(null);
  React.useLayoutEffect(() => {
    const place = () => {
      const from = anchor.current?.getBoundingClientRect();
      const box = pop.current?.getBoundingClientRect();
      if (!from || !box) return;
      const panel = anchor.current?.closest("aside, .lh-drawer, dialog")?.getBoundingClientRect() ?? from;
      const beside = panel.left - WIDTH - GAP;
      const left = beside >= GAP ? beside : Math.min(from.left, window.innerWidth - WIDTH - GAP);
      const top = beside >= GAP ? from.top : from.bottom + GAP;
      setAt({ left: Math.max(GAP, left), top: Math.max(GAP, Math.min(top, window.innerHeight - box.height - GAP)) });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

  const close = React.useRef(onClose);
  close.current = onClose;
  // A hidden element takes no focus, so the picker takes it when it has its place.
  const placed = at !== null;
  React.useEffect(() => {
    if (placed) pop.current?.querySelector<HTMLElement>("[data-first]")?.focus({ preventScroll: true });
  }, [placed]);
  React.useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as globalThis.Node;
      if (!pop.current?.contains(target) && !anchor.current?.contains(target)) close.current(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [anchor]);

  const settle = (next: Rgba) => {
    sent.current = next;
    if (!sameColour(next, value)) onChange(next);
  };
  const choose = (next: Rgba) => {
    setShown({ hsv: toHsv(next), a: next.a });
    settle(next);
  };
  /** `held`: the pointer or the key is still down, so only the picture follows. */
  const change = (patch: { hsv?: Partial<Hsv>; a?: number }, held: boolean) => {
    const next = { hsv: { ...shown.hsv, ...patch.hsv }, a: patch.a ?? shown.a };
    const result = fromHsv(next.hsv, next.a);
    setShown(next);
    dragging.current = held;
    onHold(held ? result : null);
    if (held) live?.show(() => onChange(result));
    else {
      settle(result);
      live?.end();
    }
  };
  const giveUp = () => {
    dragging.current = false;
    onHold(null);
    live?.end();
    const back = sent.current ?? start;
    setShown({ hsv: toHsv(back), a: back.a });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (dragging.current) giveUp();
      onClose(true);
      return;
    }
    if (event.key !== "Tab") return;
    // The drawer around the inspector keeps Tab to itself; here the picker does.
    event.stopPropagation();
    if (pop.current) keepTab(event.nativeEvent, pop.current);
  };

  const Dropper = eyeDropper();
  const [picking, setPicking] = React.useState<AbortController | null>(null);
  React.useEffect(() => () => picking?.abort(), [picking]);
  const pick = async () => {
    if (Dropper) {
      // Escape ends it without a colour.
      const result = await new Dropper().open().catch(() => null);
      const picked = result && parseColour(result.sRGBHex, shown.a);
      if (picked) choose(picked);
      return;
    }
    const search = new AbortController();
    setPicking(search);
    const picked = await pickFromCanvas(search.signal);
    if (search.signal.aborted) return;
    setPicking(null);
    if (picked) choose({ ...picked, a: shown.a });
  };
  const { h, s, v } = shown.hsv;
  const percent = (part: number) => Math.round(part * 100);
  const swatches = (heading: string, items: UsedColour[]) =>
    items.length > 0 ? (
      <div className="lh-colour-list" role="group" aria-label={heading}>
        <span className="lh-colour-heading" aria-hidden="true">
          {heading}
        </span>
        <div>
          {items.map((item) => {
            const label = [item.name, hexOf(item.colour), item.colour.a < 255 ? `${percent(item.colour.a / 255)}%` : null].filter(Boolean).join(", ");
            return (
              <button
                key={`${item.name ?? ""}${label}`}
                type="button"
                className="lh-colour-swatch"
                aria-label={label}
                title={label}
                aria-pressed={sameColour(item.colour, colour)}
                onClick={() => choose(withAlpha ? item.colour : { ...item.colour, a: shown.a })}
              >
                <span style={{ background: cssOf(item.colour) }} />
              </button>
            );
          })}
        </div>
      </div>
    ) : null;

  return createPortal(
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      ref={pop}
      className="lh-colour-pop"
      data-editor-popover
      role="dialog"
      aria-label={t("colour.title", { name })}
      style={{ width: WIDTH, left: at?.left ?? 0, top: at?.top ?? 0, visibility: at ? undefined : "hidden" }}
      onKeyDown={onKeyDown}
    >
      <Track
        className="lh-colour-area"
        first
        label={t("colour.area")}
        text={t("colour.areaValue", { s: percent(s), v: percent(v) })}
        x={s}
        y={1 - v}
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${cssOf(fromHsv({ h, s: 1, v: 1 }))})` }}
        dot={cssOf({ ...colour, a: 255 })}
        onChange={(x, y, held) => change({ hsv: { s: x, v: 1 - y } }, held)}
        onCancel={giveUp}
      />
      <div className="lh-colour-tracks">
        <div>
          <Track className="lh-colour-hue" label={t("colour.hue")} text={`${Math.round(h)}°`} x={h / 360} step={1 / 360} dot={cssOf(fromHsv({ h, s: 1, v: 1 }))} onChange={(x, _, held) => change({ hsv: { h: Math.min(359.99, x * 360) } }, held)} onCancel={giveUp} />
          {withAlpha ? (
            <Track
              className="lh-colour-alpha"
              label={t("colour.alpha")}
              text={`${percent(shown.a / 255)}%`}
              x={shown.a / 255}
              style={{ "--colour": cssOf({ ...colour, a: 255 }) } as React.CSSProperties}
              dot={cssOf(colour)}
              onChange={(x, _, held) => change({ a: Math.round(x * 255) }, held)}
              onCancel={giveUp}
            />
          ) : null}
        </div>
        {Dropper || canPickFromCanvas() ? (
          <button
            type="button"
            className="lh-colour-dropper"
            aria-label={t(Dropper ? "colour.pick" : "colour.pickCanvas")}
            title={t(Dropper ? "colour.pick" : "colour.pickCanvas")}
            aria-pressed={Dropper ? undefined : picking !== null}
            onClick={() => void pick()}
          >
            <Pipette size={16} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {swatches(t("colour.tokens"), lists.tokens)}
      {swatches(t("colour.used"), lists.used)}
    </div>,
    document.body,
  );
};

/** A slider along one side, or over an area when `y` is given. The arrows move it by one percent, with Shift by ten. */
const Track: React.FC<{
  className: string;
  label: string;
  text: string;
  x: number;
  y?: number;
  step?: number;
  first?: boolean;
  style?: React.CSSProperties;
  dot: string;
  onChange: (x: number, y: number, held: boolean) => void;
  onCancel: () => void;
}> = ({ className, label, text, x, y, step = 0.01, first, style, dot, onChange, onCancel }) => {
  const at = React.useRef({ x, y: y ?? 0 });
  const keyHeld = React.useRef(false);
  at.current = { x, y: y ?? 0 };
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const move = (event: React.PointerEvent<HTMLDivElement>, held: boolean) => {
    const box = event.currentTarget.getBoundingClientRect();
    onChange(clamp((event.clientX - box.left) / Math.max(1, box.width)), clamp((event.clientY - box.top) / Math.max(1, box.height)), held);
  };
  const release = () => {
    if (!keyHeld.current) return;
    keyHeld.current = false;
    onChange(at.current.x, at.current.y, false);
  };
  return (
    <div
      className={`lh-colour-track ${className}`}
      role="slider"
      tabIndex={0}
      data-first={first || undefined}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(x * 100)}
      aria-valuetext={text}
      style={style}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        move(event, true);
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1 && (event.currentTarget.hasPointerCapture?.(event.pointerId) ?? true)) move(event, true);
      }}
      onPointerUp={(event) => {
        if (event.button === 0) move(event, false);
      }}
      onPointerCancel={onCancel}
      onKeyDown={(event) => {
        // The picker gives the old colour back; leaving the track must not set it again.
        if (event.key === "Escape") keyHeld.current = false;
        const by = event.shiftKey ? 10 * step : step;
        const [dx, dy] = ({ ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] } as Record<string, [number, number]>)[event.key] ?? [0, 0];
        if (dx === 0 && dy === 0) return;
        event.preventDefault();
        keyHeld.current = true;
        // On a single track up means more, as in every other slider.
        if (y === undefined) onChange(clamp(at.current.x + dx - dy), 0, true);
        else onChange(clamp(at.current.x + dx), clamp(at.current.y + dy), true);
      }}
      onKeyUp={release}
      onBlur={release}
    >
      <span className="lh-colour-dot" style={{ left: `${x * 100}%`, top: y === undefined ? "50%" : `${y * 100}%`, background: dot }} />
    </div>
  );
};
