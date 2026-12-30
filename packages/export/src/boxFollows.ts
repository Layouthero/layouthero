// Whether the box of a layer is one the page works out. A Fixed size mode does not say it alone: a percent size
// stands over the stored size, and a width range can give the layer another one.
import type { Node } from "@layouthero/core";

const percent = (sizes: Node["size_rel"]): boolean => sizes?.width !== undefined || sizes?.height !== undefined;

/** A side fills, follows the content, or is a percent. For what a width range writes anew, this is enough. */
export const boxFollows = (node: Node): boolean => node.size_mode.some((mode) => mode !== "fixed") || percent(node.size_rel);

/** As `boxFollows`, or a width range changes the box. For what is written once for every width. */
export const boxFollowsAtSomeWidth = (node: Node): boolean =>
  boxFollows(node) || (node.width_overrides ?? []).some(({ set }) => set.size_mode !== undefined || set.size !== undefined || percent(set.size_rel));
