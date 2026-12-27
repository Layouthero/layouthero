// SE05 — local build manifest and identity classification.
// This local app is unsigned and served without a pinned origin domain, so
// classifyBuild reports it as a fork ("unofficial") with its reasons.
import { classifyBuild, type BuildIdentityResult, type BuildManifest } from "@layouthero/quality";
// The one version of the release, for the app and the command line: the build writes it in.
import rootPackage from "../../../../package.json";

export function currentBuildManifest(): BuildManifest {
  return {
    name: "LayoutHero (local build)",
    signingKeyFingerprint: null,
    originDomain: null,
  };
}

export function currentBuildVersion(): string {
  return rootPackage.version;
}

export function currentBuildIdentity(): BuildIdentityResult {
  return classifyBuild(currentBuildManifest());
}
