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

/** An empty upstream repository. */
function upstream(): string {
  return repo("drift-up-");
}

/** Commits a change to `up` and returns the commit; tags it when `tag` is given. */
function commit(up: string, tag?: string): string {
  write(up, "guard-git.mjs", `// ${tag ?? "untagged"}\n`);
  git(up, "add", ".");
  git(up, "commit", "-q", "-m", tag ?? "untagged");
  if (tag !== undefined) git(up, "tag", tag);
  return git(up, "rev-parse", "HEAD");
}

/** Commits a change to `up` and tags it `tag`; returns the commit. */
function release(up: string, tag: string): string {
  return commit(up, tag);
}

function url(up: string): string {
  return `file://${up}`;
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

/** The commit named by a drift message, anchored on the whole single-line message. */
function differsFrom(stderr: string): string | undefined {
  return /^guard-git-drift: guard-git\/ differs from ([0-9a-f]{40}): tree [0-9a-f]{40}, upstream [0-9a-f]{40}\n$/.exec(stderr)?.[1];
}

const OK = { status: 0, stdout: "guard-git-drift: ok\n", stderr: "" };

describe("scripts/guard-git-drift.mjs [SCHEMA-009]", () => {
  it("[SCHEMA-009] passes on an unedited squash of a tagged commit", () => {
    const up = upstream();
    release(up, "v0.1.0");
    expect(check(host(url(up), "v0.1.0"), url(up))).toMatchObject(OK);
  });

  it("[SCHEMA-009] fails when a file under guard-git/ was edited", () => {
    const up = upstream();
    const v1 = release(up, "v0.1.0");
    const dir = host(url(up), "v0.1.0");
    write(dir, "guard-git/guard-git.mjs", "// edited\n");
    git(dir, "commit", "-q", "-am", "edit");
    const r = check(dir, url(up));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(differsFrom(r.stderr)).toBe(v1);
  });

  it("[SCHEMA-009] fails when the squash is of an untagged upstream commit", () => {
    const up = upstream();
    release(up, "v0.1.0");
    const untagged = commit(up);
    const r = check(host(url(up), "main"), url(up));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(`guard-git-drift: ${untagged} is not reachable from a v* tag of ${JSON.stringify(url(up))}\n`);
  });

  it("[SCHEMA-009] fails when no commit has a git-subtree-dir trailer", () => {
    const dir = repo("drift-none-");
    write(dir, "guard-git/guard-git.mjs", "// one\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "copied by hand");
    const r = check(dir, url(upstream()));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe("guard-git-drift: no commit has a git-subtree-dir: guard-git trailer\n");
  });

  it("[SCHEMA-009] fails when the newest subtree commit has no git-subtree-split trailer", () => {
    const dir = repo("drift-nosplit-");
    write(dir, "guard-git/guard-git.mjs", "// one\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "Squashed\n\ngit-subtree-dir: guard-git");
    const head = git(dir, "rev-parse", "HEAD");
    const r = check(dir, url(upstream()));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(`guard-git-drift: commit ${head} has no valid git-subtree-split trailer\n`);
  });

  it("[SCHEMA-009] uses the newest subtree squash", () => {
    const up = upstream();
    release(up, "v0.1.0");
    release(up, "v0.2.0");
    const dir = host(url(up), "v0.1.0");
    git(dir, "subtree", "pull", "--prefix", "guard-git", "--squash", url(up), "v0.2.0");
    expect(check(dir, url(up))).toMatchObject(OK);
  });

  it("[SCHEMA-009] uses the newest squash, not the highest tag, when it is an older tag", () => {
    const up = upstream();
    release(up, "v0.1.0");
    release(up, "v0.2.0");
    const dir = host(url(up), "v0.1.0");
    git(dir, "subtree", "pull", "--prefix", "guard-git", "--squash", url(up), "v0.2.0");
    git(dir, "subtree", "pull", "--prefix", "guard-git", "--squash", url(up), "v0.1.0");
    expect(git(dir, "rev-parse", "HEAD:guard-git")).toBe(git(up, "rev-parse", "v0.1.0^{tree}"));
    expect(check(dir, url(up))).toMatchObject(OK);
  });

  it("[SCHEMA-009] fails when guard-git/ is the older tag's tree after a newer squash", () => {
    const up = upstream();
    release(up, "v0.1.0");
    const v2 = release(up, "v0.2.0");
    const dir = host(url(up), "v0.1.0");
    git(dir, "subtree", "pull", "--prefix", "guard-git", "--squash", url(up), "v0.2.0");
    write(dir, "guard-git/guard-git.mjs", "// v0.1.0\n");
    git(dir, "commit", "-q", "-am", "revert to v0.1.0");
    expect(git(dir, "rev-parse", "HEAD:guard-git")).toBe(git(up, "rev-parse", "v0.1.0^{tree}"));
    const r = check(dir, url(up));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(differsFrom(r.stderr)).toBe(v2);
  });

  it("[SCHEMA-009] fails when the remote can't be reached", () => {
    const up = upstream();
    release(up, "v0.1.0");
    const dir = host(url(up), "v0.1.0");
    const r = check(dir, `file://${join(tempDir("drift-gone-"), "missing")}`);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/^guard-git-drift: git fetch failed: [^\n]*\n$/);
  });

  it("[SCHEMA-009] prints a rejected argument escaped on one line", () => {
    const r = spawnSync(process.execPath, ["--no-env-file", script, "\n::error::x"], { cwd: tempDir("drift-arg-"), encoding: "utf8", env: testEnv(), timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/^guard-git-drift: usage: [^\n]*\n$/);
    expect(r.stderr).not.toContain("::error::x\n");
  });
});
