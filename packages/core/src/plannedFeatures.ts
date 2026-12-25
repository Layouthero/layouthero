// V5-F01: the names of the required document features of V4.1, fixed before the fields exist.
//
// A name here is NOT supported. It must not be in SUPPORTED_FORMAT_FEATURES of TypeScript or of Rust:
// a build that lists a feature it cannot read opens the file and drops the fields. The card that adds a
// field moves its name to that list in the same commit that reads, writes, draws and exports it. The
// full rule is in docs/native-engine/DOCUMENT-COMMANDS.md, "Required features".

export interface PlannedFeature {
  name: string;
  /** The V4.1 card that adds the fields. */
  card: string;
  /** What a document that declares the name holds. */
  fields: string;
}

export const PLANNED_FORMAT_FEATURES: readonly PlannedFeature[] = [
  { name: "paint.on-content.2", card: "V5-F04", fields: "shadows and blur drawn on the letters of a text" },
  { name: "paint.blend.2", card: "V5-F04", fields: "further blend modes of fills and layers" },
  { name: "paint.effects.2", card: "V5-F04", fields: "a shadow behind a see-through fill, several layer blurs, a progressive blur" },
  { name: "tokens.types.1", card: "V5-F05", fields: "number, text, boolean, shadow, opacity and stroke tokens" },
  { name: "tokens.modes.2", card: "V5-F05", fields: "mode axes of the project's own and a mode set on a frame" },
  { name: "tokens.bindings.2", card: "V5-F05", fields: "a token bound to size, text, stroke, shadow or visibility" },
  { name: "components.states.1", card: "V5-F06", fields: "a variant marked hover, focus, pressed or disabled" },
  { name: "shapes.1", card: "V5-F07", fields: "polygon, star, arrow and arc layers" },
  { name: "node.flip.1", card: "V5-F07", fields: "a mirrored layer" },
  { name: "node.aspect-lock.1", card: "V5-F07", fields: "locked proportions of a layer" },
  { name: "paint.image-crop.1", card: "V5-F07", fields: "the part of an image a layer shows" },
  { name: "guides.1", card: "V5-F08", fields: "ruler guides of a frame; row and square layout grids" },
  { name: "icons.1", card: "V5-F09", fields: "a layer that keeps the set, name and licence of its icon" },
  { name: "components.properties.2", card: "V5-F10", fields: "a property that swaps a nested instance" },
  { name: "components.description.1", card: "V5-F10", fields: "the description of a component" },
  { name: "export.settings.1", card: "V5-F14", fields: "export formats, scales and name suffix kept on a layer" },
];
