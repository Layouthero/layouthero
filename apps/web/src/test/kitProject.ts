import type { Page } from "playwright";
import { instantiateStarterKit, starterKitAssetDrafts, type StarterKitId } from "../kits/starterKits.ts";
import { importDocument } from "./browserApp.ts";

/**
 * A project made of one of the small kits that the New project screen no longer offers. It goes in
 * through the file input of the project list, so the test still starts from what the app stored.
 */
export async function importKit(page: Page, base: string, kit: StarterKitId, title: string): Promise<string> {
  const images = starterKitAssetDrafts(kit).map(({ mimeType, bytes, width, height, license, source }) => ({ mimeType, bytes, width, height, license, source }));
  return importDocument(page, base, instantiateStarterKit(kit, title), images);
}
