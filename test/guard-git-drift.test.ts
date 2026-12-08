// The drift check that guard-git/ is an unedited, tagged copy of upstream (SCHEMA-009).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { testEnv } from "./helpers/env.js";

const script = join(import.meta.dirname, "..", "scripts", "guard-git-drift.mjs");
const dirs: string[] = [];
vi.setConfig({ testTimeout: 30_000 });
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

const IDENTITY = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
function git(dir: string, ...args: string[]): string {
  const r = spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd: dir, encoding: "utf8", env: testEnv(IDENTITY) });
  expect(r.status).toBe(0);
  return r.stdout.trim();
}
function write(dir: string, file: string, text: string): void {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), text);
}
function repo(prefix: string): string {
  const dir = tempDir(prefix);
  git(dir, "init", "-q");
  return dir;
}

/** An upstream with `v0.1.0` on its first commit and a second commit on `main`, untagged unless `tagSecond` is set, then `v0.2.0`; returns its file:// URL. */
function upstream(tagSecond = false): string {
  const dir = repo("drift-up-");
  write(dir, "guard-git.mjs", "// one\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "one");
  git(dir, "tag", "v0.1.0");
  write(dir, "guard-git.mjs", "// two\n");
  git(dir, "commit", "-q", "-am", "two");
  if (tagSecond) git(dir, "tag", "v0.2.0");
  return `file://${dir}`;
}

/** A host whose guard-git/ is a squash of upstream's `ref`. */
function host(remote: string, ref: string): string {
  const dir = repo("drift-host-");
  write(dir, "README.md", "host\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "host");
  git(dir, "subtree", "add", "--prefix", "guard-git", "--squash", remote, ref);
  return dir;
}

function check(cwd: string, remote: string) {
  return spawnSync(process.execPath, ["--no-env-file", script, "--remote", remote], { cwd, encoding: "utf8", env: testEnv(), timeout: 20_000 });
}

describe("scripts/guard-git-drift.mjs [SCHEMA-009]", () => {
  it("[SCHEMA-009] passes on an unedited squash of a tagged commit", () => {
    const remote = upstream();
    const r = check(host(remote, "v0.1.0"), remote);
    expect(r).toMatchObject({ status: 0, stdout: "guard-git-drift: ok\n", stderr: "" });
  });

  it("[SCHEMA-009] fails when a file under guard-git/ was edited", () => {
    const remote = upstream();
    const dir = host(remote, "v0.1.0");
    write(dir, "guard-git/guard-git.mjs", "// edited\n");
    git(dir, "commit", "-q", "-am", "edit");
    const r = check(dir, remote);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("guard-git/ differs from");
  });

  it("[SCHEMA-009] fails when the squash is of an untagged upstream commit", () => {
    const remote = upstream();
    const r = check(host(remote, "main"), remote);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("is not reachable from a v* tag");
  });

  it("[SCHEMA-009] fails when no commit has a git-subtree-dir trailer", () => {
    const dir = repo("drift-none-");
    write(dir, "guard-git/guard-git.mjs", "// one\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "copied by hand");
    const r = check(dir, upstream());
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("no commit has a git-subtree-dir: guard-git trailer");
  });

  it("[SCHEMA-009] fails when the newest subtree commit has no git-subtree-split trailer", () => {
    const dir = repo("drift-nosplit-");
    write(dir, "guard-git/guard-git.mjs", "// one\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "Squashed\n\ngit-subtree-dir: guard-git");
    const r = check(dir, upstream());
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("has no valid git-subtree-split trailer");
  });

  it("[SCHEMA-009] uses the newest subtree squash", () => {
    const remote = upstream(true);
    const dir = host(remote, "v0.1.0");
    git(dir, "subtree", "pull", "--prefix", "guard-git", "--squash", remote, "v0.2.0");
    const r = check(dir, remote);
    expect(r).toMatchObject({ status: 0, stdout: "guard-git-drift: ok\n", stderr: "" });
  });

  it("[SCHEMA-009] fails when guard-git/ is the older tag's tree after a newer squash", () => {
    const remote = upstream(true);
    const dir = host(remote, "v0.1.0");
    git(dir, "subtree", "pull", "--prefix", "guard-git", "--squash", remote, "v0.2.0");
    write(dir, "guard-git/guard-git.mjs", "// one\n");
    git(dir, "commit", "-q", "-am", "revert to v0.1.0");
    const r = check(dir, remote);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("guard-git/ differs from");
  });

  it("[SCHEMA-009] fails when the remote can't be reached", () => {
    const remote = upstream();
    const dir = host(remote, "v0.1.0");
    const r = check(dir, `file://${join(tempDir("drift-gone-"), "missing")}`);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/^guard-git-drift: git fetch failed: /);
  });

  it("[SCHEMA-009] prints a rejected argument escaped on one line", () => {
    const r = spawnSync(process.execPath, ["--no-env-file", script, "\n::error::x"], { cwd: tempDir("drift-arg-"), encoding: "utf8", env: testEnv(), timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
    expect(r.stderr).not.toContain("::error::x\n");
  });
});
