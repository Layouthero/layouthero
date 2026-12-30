// Whether the box of a layer is one the page works out. A Fixed size mode does not say it alone: a width range can
// give the layer another size.
import type { Node } from "@layouthero/core";

/** A side fills or follows the content. For what a width range writes anew, this is enough. */
export const boxFollows = (node: Node): boolean => node.size_mode.some((mode) => mode !== "fixed");

/** As `boxFollows`, or a width range changes the box. For what is written once for every width. */
export const boxFollowsAtSomeWidth = (node: Node): boolean =>
  boxFollows(node) || (node.width_overrides ?? []).some(({ set }) => set.size_mode !== undefined || set.size !== undefined);
