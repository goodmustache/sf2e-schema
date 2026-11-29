#!/usr/bin/env node
// Runs `buf breaking` against the latest released `v*` tag.
//
// Base ref: $BUF_BREAKING_AGAINST, else the highest release tag `vX.Y.Z`
// (pre-release and non-semver `v*` tags are ignored). With no release tag yet
// there is nothing released to break, so the check is skipped (exit 0).
// If `git tag` itself fails (for example outside a git repository), the check
// fails (exit 1) rather than mistaking the error for "no tag".
import { execFileSync, spawnSync } from "node:child_process";

const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/**
 * Highest release tag (`vX.Y.Z`, compared numerically), or undefined when there is none.
 * Pre-release (`v1.0.0-rc.1`) and non-semver (`vnext`) tags are ignored. Throws if `git tag` fails.
 */
export function latestTag(cwd = process.cwd(), env = process.env) {
  const r = spawnSync("git", ["tag", "--list", "v*"], { cwd, env, encoding: "utf8" });
  if (r.error) throw new Error(`git tag failed: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`git tag failed (exit ${r.status}): ${r.stderr.trim()}`);
  const releases = r.stdout
    .split("\n")
    .map((l) => l.trim())
    .flatMap((tag) => {
      const m = RELEASE_TAG.exec(tag);
      return m ? [{ tag, v: m.slice(1).map(Number) }] : [];
    });
  releases.sort((a, b) => b.v[0] - a.v[0] || b.v[1] - a.v[1] || b.v[2] - a.v[2]);
  return releases[0]?.tag;
}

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
