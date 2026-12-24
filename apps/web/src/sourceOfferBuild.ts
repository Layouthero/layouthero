// SE02 / D32 — build-time value for VITE_SOURCE_OFFER_URL (used by vite.config.ts).
// Precedence: an explicit https:// value from the environment wins; otherwise a link to the
// exact commit of a clean tree; otherwise nothing (SourceLink then falls back to the repository).
export const SOURCE_REPOSITORY_URL = "https://github.com/layouthero/layouthero";

export interface SourceOfferBuildInput {
  /** process.env.VITE_SOURCE_OFFER_URL */
  configured: string | undefined;
  /** `git rev-parse HEAD`, or undefined when git is unavailable. */
  sha: string | undefined;
  /** True when the working tree has uncommitted changes: the SHA would not describe the build. */
  dirty: boolean;
}

export function resolveSourceOfferUrl(input: SourceOfferBuildInput): string | undefined {
  const configured = input.configured?.trim();
  if (configured) return configured.startsWith("https://") ? configured : undefined;
  if (input.dirty || !input.sha || !/^[0-9a-f]{40}$/.test(input.sha)) return undefined;
  return `${SOURCE_REPOSITORY_URL}/tree/${input.sha}`;
}
