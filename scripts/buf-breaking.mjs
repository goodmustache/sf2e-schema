#!/usr/bin/env bun
// Runs `buf breaking` against the latest released `v*` tag.
//
// Base ref: $BUF_BREAKING_AGAINST, else the highest release tag `vX.Y.Z`
// (pre-release and non-semver `v*` tags are ignored). With no release tag yet
// there is nothing released to break, so the check is skipped (exit 0).
// If `git tag` itself fails (for example outside a git repository), the check
// fails (exit 1) rather than mistaking the error for "no tag".
import { spawnSync } from "node:child_process";
import { errorForLog, escapeForLog } from "./cli.mjs";
import { latestTag } from "./release.mjs";

export { latestTag };

/** A git ref or sha: no `,` or `#` (buf input options), no `..`, and not a flag. */
const REF = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._/-]*$/;

if (import.meta.main) {
  const override = process.env.BUF_BREAKING_AGAINST;
  if (override && !REF.test(override)) {
    console.error(
      `buf-breaking: BUF_BREAKING_AGAINST must be a git ref, got ${escapeForLog(override)}`,
    );
    process.exit(1);
  }
  let base;
  try {
    base =
      override ||
      latestTag(process.cwd(), {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      });
  } catch (e) {
    console.error(`buf-breaking: ${errorForLog(e)}`);
    process.exit(1);
  }
  if (!base) {
    console.log("buf-breaking: no v* tag yet; skipping.");
    process.exit(0);
  }
  console.log(`buf-breaking: comparing against ${escapeForLog(base)}`);
  // The breaking report goes to stdout and stays as buf prints it; stderr is relayed escaped, whatever the status.
  const r = spawnSync(
    "buf",
    ["breaking", "--against", `.git#${override ? "ref" : "tag"}=${base}`],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["inherit", "inherit", "pipe"],
    },
  );
  const stderr = String(r.stderr ?? "").trim();
  if (stderr) console.error(`buf-breaking: ${escapeForLog(stderr)}`);
  if (r.error) console.error(`buf-breaking: ${errorForLog(r.error)}`);
  else if (r.status === null)
    console.error(
      `buf-breaking: ${escapeForLog(`buf was stopped by signal ${r.signal}`)}`,
    );
  process.exit(r.status ?? 1);
}
