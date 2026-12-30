// 0.5.2: the colour and unit choice changes only what the code view shows
// and copies. The files a download contains stay byte for byte as today, and
// the node CSS the bundle carries stays in px and HEX.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DocumentStore, createOwnerActor } from "@layouthero/core";
import { buildExportBundle } from "../export/exportBundle";
import { makeInspectDocument } from "../test/exportDocFixture";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests, setCodeUnits } from "../preferences";

const session = {
  getNamedPoints: () => [],
  markDirty: () => undefined,
  save: async () => ({ ok: true }),
  listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
} as never;

async function build() {
  const store = new DocumentStore({ document: makeInspectDocument(), defaultActor: createOwnerActor("owner-1") });
  const built = await buildExportBundle(store.getDocument(), session);
  if (!built.ok) throw new Error("export failed");
  return built.value;
}

const fingerprint = (files: readonly { path: string; text?: string; bytes?: Uint8Array }[]) =>
  files.map((file) => `${file.path}:${file.text ?? Array.from(file.bytes ?? []).join(",")}`);

beforeEach(() => {
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  resetPreferencesCacheForTests();
});

afterEach(() => {
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  resetPreferencesCacheForTests();
});

describe("downloads with a colour and unit choice switched on", () => {
  it("produce the same files as with the default choice", async () => {
    const baseline = await build();
    setCodeUnits({ color: "android", unit: "dp", scale: 2 });
    const chosen = await build();
    expect(fingerprint(chosen.files)).toEqual(fingerprint(baseline.files));
    expect(chosen.nodeCss).toEqual(baseline.nodeCss);
    const css = chosen.files.find((file) => file.kind === "css")!;
    expect(css.text).toContain("px");
    expect(css.text).not.toContain("dp");
    expect(css.text).not.toContain("0xFF");
  });
});
