// The two choices above the code: colours and units, and the design scale
// when the unit is pt or dp. One component for Deliver and for the Code tab
// of the inspector, so the choice is the same everywhere.
import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import {
  CODE_COLOR_FORMATS,
  CODE_LENGTH_UNITS,
  codeColorLabel,
  DESIGN_SCALES,
  type CodeColorFormat,
  type CodeLengthUnit,
  type DesignScale,
} from "../canvas/codeUnits.ts";
import { setCodeUnits, useCodeUnits } from "../preferences.ts";

export const CodeUnitsControls: React.FC<{ testIdPrefix?: string }> = ({ testIdPrefix = "code" }) => {
  const { t } = useI18n();
  const units = useCodeUnits();
  return (
    <div className="lh-code-units" data-testid={`${testIdPrefix}-units`}>
      <label className="lh-code-layer">
        <span>{t("deliver.code.colors")}</span>
        <select
          className="lh-inspector-input"
          data-testid={`${testIdPrefix}-color-select`}
          value={units.color}
          onChange={(event) => setCodeUnits({ ...units, color: event.currentTarget.value as CodeColorFormat })}
        >
          {CODE_COLOR_FORMATS.map((format) => <option key={format} value={format}>{codeColorLabel(format)}</option>)}
        </select>
      </label>
      <label className="lh-code-layer">
        <span>{t("deliver.code.units")}</span>
        <select
          className="lh-inspector-input"
          data-testid={`${testIdPrefix}-unit-select`}
          value={units.unit}
          onChange={(event) => setCodeUnits({ ...units, unit: event.currentTarget.value as CodeLengthUnit })}
        >
          {CODE_LENGTH_UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
        </select>
      </label>
      {units.unit === "pt" || units.unit === "dp" ? (
        <label className="lh-code-layer">
          <span>{t("deliver.code.designScale")}</span>
          <select
            className="lh-inspector-input"
            data-testid={`${testIdPrefix}-scale-select`}
            value={units.scale}
            onChange={(event) => setCodeUnits({ ...units, scale: Number(event.currentTarget.value) as DesignScale })}
          >
            {DESIGN_SCALES.map((scale) => <option key={scale} value={scale}>{`${scale}×`}</option>)}
          </select>
        </label>
      ) : null}
    </div>
  );
};
