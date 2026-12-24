#!/usr/bin/env node
// SE01 — write apps/web/public/THIRD-PARTY-NOTICES.txt (copied into the web build and precached).
// `--check` writes nothing and exits 1 when the committed file differs from the dependency trees.
// Run: node scripts/se01/build-notices.mts [--check]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { collectComponents, noticesPath, parseNoticeIds, readCommittedNotices, renderNotices } from "./notices.mts";

const rendered = renderNotices(collectComponents());
if (process.argv.includes("--check")) {
  if (readCommittedNotices() !== rendered) {
    console.error("[se01] THIRD-PARTY-NOTICES.txt is stale: run `pnpm run notices`");
    process.exit(1);
  }
  console.log("[se01] notices up to date");
} else {
  mkdirSync(dirname(noticesPath()), { recursive: true });
  writeFileSync(noticesPath(), rendered);
  console.log(`[se01] wrote ${parseNoticeIds(rendered).length} components to apps/web/public/THIRD-PARTY-NOTICES.txt`);
}
