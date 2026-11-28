#!/usr/bin/env node
// Runs `buf breaking` against the latest released `v*` tag.
//
// Base ref: $BUF_BREAKING_AGAINST, else the highest semver `v*` tag. With no
// tag yet there is nothing released to break, so the check is skipped (exit 0).
import { execFileSync, spawnSync } from "node:child_process";

/** Highest `v*` tag by semver order, or undefined when there is none. */
export function latestTag(cwd = process.cwd()) {
  const r = spawnSync("git", ["tag", "--list", "v*", "--sort=-v:refname"], { cwd, encoding: "utf8" });
  if (r.status !== 0) return undefined;
  return r.stdout.split("\n").find((l) => l.trim() !== "");
}

if (import.meta.main) {
  const override = process.env.BUF_BREAKING_AGAINST;
  const base = override || latestTag();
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
