import * as React from "react";
import { LiveEditContext } from "./liveEdit.ts";

/**
 * A slider beside the field of the same number. The picture follows the thumb (LiveEditContext) and nothing is
 * stored until it is let go: a drag or a held key is one `onCommit`, so one undo step. Escape takes it back.
 * A value outside the slider stays as it is; the thumb then stands at the end.
 */
export const Slider: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
  /** The value under the held thumb, for the field beside it; null when it is let go or taken back. */
  onHold?: (value: number | null) => void;
}> = ({ label, value, min, max, step, disabled = false, onCommit, onHold }) => {
  const live = React.useContext(LiveEditContext);
  const input = React.useRef<HTMLInputElement>(null);
  const draft = React.useRef<number | null>(null);
  const keyHeld = React.useRef(false);
  // The thumb is held by a pointer, and Escape has ended that drag: its other moves say nothing.
  const pressed = React.useRef(false);
  const ended = React.useRef(false);
  const [shown, setShown] = React.useState<number | null>(null);

  const drop = () => {
    draft.current = null;
    keyHeld.current = false;
    setShown(null);
    onHold?.(null);
    live?.end();
  };
  const finish = () => {
    const next = draft.current;
    if (next === null) return;
    drop();
    if (next !== value) onCommit(next);
  };
  const latest = React.useRef(finish);
  latest.current = finish;
  // The browser says "change" when the thumb is let go; React's onChange comes with every move.
  React.useEffect(() => {
    const element = input.current;
    if (!element) return;
    const released = () => {
      if (!keyHeld.current) latest.current();
    };
    element.addEventListener("change", released);
    return () => element.removeEventListener("change", released);
  }, []);
  // The layer may go away under a held thumb.
  const end = React.useRef(live);
  end.current = live;
  React.useEffect(() => () => void (draft.current !== null && end.current?.end()), []);

  return (
    <input
      ref={input}
      type="range"
      className="lh-slider"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={shown ?? value}
      disabled={disabled}
      onPointerDown={() => {
        pressed.current = true;
        ended.current = false;
      }}
      onPointerUp={() => {
        pressed.current = false;
      }}
      onPointerCancel={() => {
        pressed.current = false;
      }}
      onChange={(event) => {
        if (ended.current && pressed.current) return;
        const next = Number(event.currentTarget.value);
        draft.current = next;
        setShown(next);
        onHold?.(next);
        live?.show(() => onCommit(next));
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && draft.current !== null) {
          event.preventDefault();
          event.stopPropagation();
          ended.current = pressed.current;
          drop();
        } else if (event.key.startsWith("Arrow") || event.key.startsWith("Page") || event.key === "Home" || event.key === "End") {
          keyHeld.current = true;
          // A pointer let go beside the slider may not have been heard of.
          pressed.current = false;
        }
      }}
      onKeyUp={() => {
        keyHeld.current = false;
        finish();
      }}
      onBlur={finish}
    />
  );
};
