import * as React from "react";
import { useSaid } from "../components/saidAt.ts";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  RotateCcw,
  RotateCw,
  type LucideIcon,
} from "lucide-react";
import { Button } from "../components/Button.tsx";
import { NumberField } from "../components/NumberField.tsx";
import { ariaShortcut, defaultShortcutFor, labelWithBinding } from "../editor/commands.ts";
import { resolveBinding } from "../editor/keymap.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { useKeymap } from "../preferences.ts";
import { ARRANGE_COMMANDS } from "./arrangeCommands.ts";
import type { ArrangeAction } from "./arrange.ts";

export type ArrangeHandler = (action: ArrangeAction) => { ok: boolean; message: string } | undefined;

/** Most layers listed in the list to align to. Thousands of options make the list slow and are not read. */
const ALIGN_TO_OPTIONS = 100;

/** What several layers have beside the buttons: the layer to align to, their spacing, tidy up. */
export interface ArrangeTools {
  alignTo: string | null;
  layers: readonly { id: string; name: string }[];
  onAlignTo: (id: string | null) => void;
  /** Set when the layers stand in one row or column; null gap: their gaps differ. */
  line: { gap: number | null } | null;
}

const ICONS: Readonly<Record<string, LucideIcon>> = {
  "align-left": AlignStartVertical,
  "align-hcenter": AlignCenterVertical,
  "align-right": AlignEndVertical,
  "align-top": AlignStartHorizontal,
  "align-vcenter": AlignCenterHorizontal,
  "align-bottom": AlignEndHorizontal,
  "distribute-horizontal": AlignHorizontalSpaceAround,
  "distribute-vertical": AlignVerticalSpaceAround,
  "rotate-ccw": RotateCcw,
  "rotate-cw": RotateCw,
};

type ArrangeCommand = (typeof ARRANGE_COMMANDS)[number];
const isTurn = (command: ArrangeCommand): boolean => command.action.kind === "rotate";
/** Left, centre, right; top, middle, bottom; the two distances. */
const SETS: readonly (readonly ArrangeCommand[])[] = [
  ARRANGE_COMMANDS.filter(({ action }) => action.kind === "align" && ["left", "hcenter", "right"].includes(action.mode)),
  ARRANGE_COMMANDS.filter(({ action }) => action.kind === "align" && ["top", "vcenter", "bottom"].includes(action.mode)),
  ARRANGE_COMMANDS.filter(({ action }) => action.kind === "distribute"),
];

const ArrangeButton: React.FC<{ command: ArrangeCommand; disabled?: boolean; reason?: string | null; onRun: () => void }> = ({ command, disabled, reason, onRun }) => {
  const { t } = useI18n();
  const keymap = useKeymap();
  const Icon = ICONS[command.id]!;
  const shortcut = resolveBinding(command.id, defaultShortcutFor(command.id), keymap);
  const label = t(command.label as MessageKey);
  return (
    <Button
      variant="icon"
      size="compact"
      data-arrange-action={command.id}
      aria-label={label}
      aria-keyshortcuts={ariaShortcut(shortcut)}
      title={reason ? `${label}. ${reason}` : labelWithBinding(label, shortcut)}
      disabled={disabled || Boolean(reason)}
      onClick={onRun}
    >
      <Icon size={16} aria-hidden="true" />
    </Button>
  );
};

/** Quarter turns beside the field of the angle. */
export const TurnButtons: React.FC<{ onArrange: ArrangeHandler; onDone?: (result: ReturnType<ArrangeHandler>) => void; disabled?: boolean }> = ({ onArrange, onDone, disabled }) => (
  <div className="lh-arrange-buttons lh-arrange-buttons--turn">
    {ARRANGE_COMMANDS.filter(isTurn).map((command) => (
      <ArrangeButton key={command.id} command={command} disabled={disabled} onRun={() => { const result = onArrange(command.action); onDone?.(result); }} />
    ))}
  </div>
);

/**
 * M6-10.04: align, distribute and rotate buttons for the inspector. What cannot work for this selection is not offered:
 * one layer has nothing to be spread out with, and a layer placed by its frame cannot be moved to a side. Such layers
 * have no row of dead buttons (their coordinates say why); several keep the turn.
 */
export const ArrangeControls: React.FC<{
  onArrange: ArrangeHandler;
  revision: number;
  disabled?: boolean;
  /** How many layers are selected. */
  count: number;
  /** Why these layers cannot be aligned, or nothing. */
  blocked?: string | null;
  tools?: ArrangeTools;
  /** The numbers of the place and the size: the sides stand over them, the turn under them. */
  children?: React.ReactNode;
}> = ({ onArrange, revision, disabled, count, blocked, tools, children }) => {
  const { t } = useI18n();
  const id = React.useId();
  const [status, setStatus] = useSaid<{ ok: boolean; message: string } | null>(null, null, revision);
  // A refusal is about the document as it was; after any later change (a shortcut, say) it is stale.
  const refused = status?.ok === false;
  React.useEffect(() => {
    if (refused) setStatus(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);
  const run = (action: ArrangeAction): boolean => {
    const result = onArrange(action);
    setStatus(result ?? null);
    return result?.ok === true;
  };
  if (blocked && count === 1) return <>{children}</>;
  const listed =
    !tools || tools.layers.length <= ALIGN_TO_OPTIONS
      ? tools?.layers ?? []
      : [...tools.layers.slice(0, ALIGN_TO_OPTIONS), ...tools.layers.slice(ALIGN_TO_OPTIONS).filter((layer) => layer.id === tools.alignTo)];
  return (
    <>
      {blocked ? null : (
      <div className="lh-arrange-buttons" role="group" aria-label={t("arrange.heading")} dir="ltr">
        {SETS.slice(0, count > 1 ? 3 : 2).map((set) => (
          <div className="lh-arrange-set" key={set[0]!.id}>
            {set.map((command) => (
              <ArrangeButton
                key={command.id}
                command={command}
                disabled={disabled}
                reason={command.action.kind === "distribute" && count < 3 ? t("arrange.needThree") : null}
                onRun={() => run(command.action)}
              />
            ))}
          </div>
        ))}
      </div>
      )}
      {blocked || !tools || count < 2 ? null : (
        <div className="lh-arrange-tools">
          <label className="lh-arrange-to" htmlFor={`${id}-align-to`}>{t("arrange.alignTo")}</label>
          <select
            id={`${id}-align-to`}
            className="lh-inspector-input"
            value={tools.alignTo ?? ""}
            disabled={disabled}
            onChange={(event) => tools.onAlignTo(event.target.value || null)}
          >
            <option value="">{t("arrange.alignToSelection")}</option>
            {listed.map((layer) => (
              <option key={layer.id} value={layer.id}>{layerLabel(layer.name)}</option>
            ))}
          </select>
          {tools.line ? (
            <>
              <label className="lh-arrange-to" htmlFor={`${id}-spacing`}>{t("arrange.spacing")}</label>
              <div className="lh-arrange-spacing">
                <NumberField
                  id={`${id}-spacing`}
                  className="lh-inspector-input"
                  ariaLabel={t("arrange.spacing")}
                  value={tools.line.gap}
                  mixedPlaceholder={t("arrange.mixed")}
                  disabled={disabled}
                  onCommit={(gap) => run({ kind: "space", gap })}
                  onInvalid={() => setStatus({ ok: false, message: t("arrange.badGap") })}
                  onRevert={() => setStatus(null)}
                />
                <Button variant="ghost" size="compact" data-arrange-action="pack-layers" disabled={disabled} onClick={() => run({ kind: "space", gap: 0 })}>
                  {t("arrange.pack")}
                </Button>
              </div>
            </>
          ) : null}
          <Button variant="ghost" size="compact" className="lh-arrange-tidy" data-arrange-action="tidy-up" disabled={disabled} onClick={() => run({ kind: "tidy" })}>
            {t("arrange.tidy")}
          </Button>
        </div>
      )}
      {children}
      {/* Several layers have no common angle: the field adds one to each and reads 0 again. One layer has its angle among its numbers. */}
      {count > 1 ? (
        <div className="lh-inspector-grid" dir="ltr">
          <div className="lh-inspector-field" data-short="∠" data-unit="°" title={t("arrange.rotateBy")}>
            <NumberField
              id={`${id}-rotate-by`}
              className="lh-inspector-input"
              label={t("arrange.rotateBy")}
              value={0}
              min={-360}
              max={360}
              data={{ "data-arrange-rotate-by": "true" }}
              disabled={disabled}
              onCommit={(degrees) => (degrees === 0 ? true : run({ kind: "rotate", degrees }))}
              onInvalid={() => setStatus({ ok: false, message: t("arrange.badAngle") })}
              onRevert={() => setStatus(null)}
            />
          </div>
          <TurnButtons onArrange={onArrange} onDone={(result) => setStatus(result ?? null)} disabled={disabled} />
        </div>
      ) : null}
      {status ? (
        <p
          className={status.ok ? "lh-inspector-status" : "lh-inspector-status lh-inspector-status--error"}
          role={status.ok ? "status" : "alert"}
        >
          {status.message}
        </p>
      ) : null}
    </>
  );
};
