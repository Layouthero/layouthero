// The one extension that ships with the app. Its code is text on purpose: it never runs in the app's page, only in
// the closed worker that extensionHost.ts starts. There is no way to add another one, and no published SDK.
import { SAMPLE_EXTENSION_MANIFEST } from "@layouthero/platform/src/extensions.ts";

export interface BundledExtension {
  manifest: unknown;
  /** Defines `activate(api)`. */
  source: string;
}

export const SAMPLE_EXTENSION: BundledExtension = {
  manifest: SAMPLE_EXTENSION_MANIFEST,
  source: `
async function activate(api) {
  await api.addPanel({ id: "sample.panel", title: "Sample design panel" });
  await api.registerCommand({
    id: "sample.rename-first",
    title: "Sample: rename first node",
    async run() {
      const read = await api.readProject();
      if (!read.ok) return read;
      const first = read.project.nodes[0];
      if (!first) return { status: "no-nodes" };
      const proposal = await api.proposeOperations(
        [{ kind: "UpdateNode", id: { value: first.id }, patch: { name: first.name + " (sample)" } }],
        "Rename the first layer"
      );
      return proposal.ok ? { status: "proposal-created" } : proposal;
    }
  });
}`,
};
