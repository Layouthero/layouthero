// The engine counts in 32-bit numbers: 139.202 comes back as 139.20199584960938. What a plan writes into a
// project is a number a person reads in the panel, so places and curves have three decimals, as the pencil's.
const THOUSANDTHS = 1000;

function rounded(value: unknown): unknown {
  if (typeof value === "number") return Math.round(value * THOUSANDTHS) / THOUSANDTHS || 0;
  if (Array.isArray(value)) return value.map(rounded);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, rounded(part)]));
  return value;
}

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The fields of a layer, or a patch of them, with the places and curves in three decimals. Paint, turn and the rest stay as they are. */
function layerFields(fields: Fields): Fields {
  const out = { ...fields };
  if (isFields(out.geometry)) {
    const { x, y, width, height } = out.geometry;
    out.geometry = { ...out.geometry, ...(rounded({ x, y, width, height }) as Fields) };
  }
  if (isFields(out.placement)) out.placement = rounded(out.placement);
  if (isFields(out.surface)) {
    out.surface = { ...out.surface };
    for (const key of ["curves", "path_box"]) {
      if ((out.surface as Fields)[key]) (out.surface as Fields)[key] = rounded((out.surface as Fields)[key]);
    }
  }
  return out;
}

/** A plan of the engine (an outlined stroke, flattened layers) with numbers fit to be stored. */
export function withPlainNumbers<P extends { operations?: unknown[] }>(plan: P): P {
  if (!plan.operations) return plan;
  return {
    ...plan,
    operations: plan.operations.map((operation) => {
      if (!isFields(operation)) return operation;
      if (isFields(operation.node)) return { ...operation, node: layerFields(operation.node) };
      if (isFields(operation.patch)) return { ...operation, patch: layerFields(operation.patch) };
      return operation;
    }),
  };
}
