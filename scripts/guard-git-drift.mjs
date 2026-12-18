#!/usr/bin/env bun
// Checks that guard-git/ is an unedited, tagged copy of upstream guard-git (SCHEMA-009).
//
// Fails unless all three hold:
//   1. the newest commit whose message has the trailer `git-subtree-dir: guard-git` has a `git-subtree-split: <sha>` trailer,
//   2. that commit's tree, fetched from the remote, equals `HEAD:guard-git`,
//   3. that commit is reachable from a `v*` tag on the remote.
// The remote is `--remote <url>`, else https://github.com/goodmustache/guard-git. An unreachable remote fails.
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errorForLog, escapeForLog } from "./cli.mjs";
import { gitEnv, processNetworkEnv } from "./network-env.mjs";

export const DEFAULT_REMOTE = "https://github.com/goodmustache/guard-git";
const PREFIX = "guard-git";
const SHA = /^[0-9a-f]{40}$/;
// git gets `PATH` and, when set, the proxy and CA variables git reads, and no `HOME`, so no user git configuration applies, and never prompts for credentials (RELEASE-006). Replace refs are ignored, so `git replace` can't make a commit read as another one.
const ENV = {
  PATH: process.env.PATH,
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_TERMINAL_PROMPT: "0",
  ...gitEnv(processNetworkEnv()),
};

/** What `git <args>` printed, or an Error carrying git's stderr. */
function git(cwd, args) {
  const r = spawnSync("git", args, {
    cwd,
    env: ENV,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error)
    throw new Error(`git ${args[0]} failed: ${errorForLog(r.error)}`);
  if (r.status !== 0)
    throw new Error(
      `git ${args[0]} failed: ${escapeForLog(String(r.stderr).trim() || `exit ${r.status}`)}`,
    );
  return String(r.stdout).trim();
}

/** The `git-subtree-split` of the newest commit whose message has the trailer `git-subtree-dir: guard-git`, else a message. */
function upstreamCommit(cwd) {
  const candidates = git(cwd, [
    "rev-list",
    "--grep=^git-subtree-dir: " + PREFIX + "$",
    "HEAD",
  ])
    .split("\n")
    .filter(Boolean);
  for (const commit of candidates) {
    const lines = git(cwd, ["show", "-s", "--format=%B", commit]).split("\n");
    if (!lines.includes(`git-subtree-dir: ${PREFIX}`)) continue;
    const split = lines.filter((l) => l.startsWith("git-subtree-split: "));
    const sha =
      split.length === 1 ? split[0].slice("git-subtree-split: ".length) : "";
    if (!SHA.test(sha))
      return {
        error: `commit ${commit} has no valid git-subtree-split trailer`,
      };
    return { sha };
  }
  return { error: `no commit has a git-subtree-dir: ${PREFIX} trailer` };
}

/** An error message, or undefined when `cwd`'s guard-git/ is an unedited copy of a tagged commit of `remote`. */
export function checkDrift(cwd, remote) {
  const found = upstreamCommit(cwd);
  if (found.error !== undefined) return found.error;
  const { sha } = found;
  const local = git(cwd, ["rev-parse", `HEAD:${PREFIX}`]);
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "guard-git-drift-")));
  try {
    git(dir, ["init", "--bare", "-q"]);
    git(dir, [
      "fetch",
      "--quiet",
      "--no-write-fetch-head",
      "--",
      remote,
      "+refs/tags/v*:refs/tags/v*",
    ]);
    if (
      spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], {
        cwd: dir,
        env: ENV,
      }).status !== 0 ||
      git(dir, ["tag", "--list", "v*", "--contains", sha]) === ""
    ) {
      return `${sha} is not reachable from a v* tag of ${escapeForLog(remote)}`;
    }
    const upstream = git(dir, ["rev-parse", `${sha}^{tree}`]);
    if (upstream !== local)
      return `${PREFIX}/ differs from ${sha}: tree ${local}, upstream ${upstream}`;
    return undefined;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let remote = DEFAULT_REMOTE;
  if (args.length === 2 && args[0] === "--remote") remote = args[1];
  else if (args.length !== 0) {
    console.error(
      `guard-git-drift: usage: guard-git-drift.mjs [--remote <url>], not ${escapeForLog(args.join(" "))}`,
    );
    process.exit(1);
  }
  let problem;
  try {
    problem = checkDrift(process.cwd(), remote);
  } catch (e) {
    problem = errorForLog(e);
  }
  if (problem !== undefined) {
    console.error(`guard-git-drift: ${problem}`);
    process.exit(1);
  }
  console.log("guard-git-drift: ok");
}
