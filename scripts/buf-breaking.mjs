#!/usr/bin/env node
// Runs `buf breaking` against the protos on the main branch.
//
// Safe to run when there is nothing to compare against: if no base ref exists
// or the base ref has no proto/ directory yet, the check is skipped (exit 0).
//
// Base ref: $BUF_BREAKING_AGAINST, else local `main`, else `origin/main`.
import { spawnSync, execFileSync } from "node:child_process";

const git = (...args) => spawnSync("git", args, { encoding: "utf8" });
const candidates = process.env.BUF_BREAKING_AGAINST ? [process.env.BUF_BREAKING_AGAINST] : ["main", "origin/main"];
const base = candidates.find((ref) => git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`).status === 0);

if (!base) {
  console.log(`buf-breaking: no base ref found (${candidates.join(", ")}); skipping.`);
  process.exit(0);
}
const protos = git("ls-tree", "-r", "--name-only", base, "--", "proto").stdout.split("\n").filter((f) => f.endsWith(".proto"));
if (protos.length === 0) {
  console.log(`buf-breaking: ${base} has no protos yet; skipping.`);
  process.exit(0);
}

console.log(`buf-breaking: comparing against ${base}`);
try {
  execFileSync("buf", ["breaking", "--against", `.git#ref=${base}`], { stdio: "inherit" });
} catch (e) {
  process.exit(e.status ?? 1);
}
