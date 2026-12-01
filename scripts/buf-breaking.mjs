#!/usr/bin/env node
// Runs `buf breaking` against the latest released `v*` tag.
//
// Base ref: $BUF_BREAKING_AGAINST, else the highest release tag `vX.Y.Z`
// (pre-release and non-semver `v*` tags are ignored). With no release tag yet
// there is nothing released to break, so the check is skipped (exit 0).
// If `git tag` itself fails (for example outside a git repository), the check
// fails (exit 1) rather than mistaking the error for "no tag".
import { execFileSync } from "node:child_process";
import { latestTag } from "./release.mjs";

export { latestTag };

if (import.meta.main) {
  const override = process.env.BUF_BREAKING_AGAINST;
  let base;
  try {
    base = override || latestTag();
  } catch (e) {
    console.error(`buf-breaking: ${e.message}`);
    process.exit(1);
  }
  if (!base) {
    console.log("buf-breaking: no v* tag yet; skipping.");
    process.exit(0);
  }
  console.log(`buf-breaking: comparing against ${base}`);
  try {
    execFileSync("buf", ["breaking", "--against", `.git#${override ? "ref" : "tag"}=${base}`], { stdio: "inherit" });
  } catch (e) {
    process.exit(e.status ?? 1);
  }
}
