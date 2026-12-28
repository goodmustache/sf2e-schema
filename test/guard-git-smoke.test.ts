// Tests for docs/specs/schema-tooling.md: the hooks are the guard-git subtree, wired into this repository (SCHEMA-007).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testEnv } from "./helpers/env.js";
import { removeTempDirs, root, tempDir } from "./helpers/workflow.js";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const read = (path: string): string => readFileSync(join(root, path), "utf8");

const settings = JSON.parse(read(".claude/settings.json")) as {
  hooks: { PreToolUse: { hooks: { command: string }[] }[] };
};
const PRE_TOOL_USE = settings.hooks.PreToolUse[0]?.hooks[0]?.command ?? "";

/** What the host needs from the working tree for the hooks to run: the subtree's entry points and the host scripts they call. */
const FILES = [
  "guard-git/guard-git.mjs",
  "guard-git/forbidden.mjs",
  "guard-git/log.mjs",
  "guard-git/githooks/pre-commit",
  "guard-git/githooks/reference-transaction",
  "scripts/repo-guard.mjs",
  "scripts/cli.mjs",
  "scripts/setup-claude.sh",
];

function git(cwd: string, ...args: string[]) {
  return spawnSync("git", args, { cwd, env: testEnv(), encoding: "utf8" });
}

/** A repository holding FILES as the working tree has them, committed without hooks, then set up by scripts/setup-claude.sh (its `claude`, `bun` and language server are stubs). */
function setUpHostRepo(): string {
  const dir = tempDir("guard-git-smoke-");
  for (const f of FILES) {
    mkdirSync(join(dir, dirname(f)), { recursive: true });
    copyFileSync(join(root, f), join(dir, f));
    chmodSync(join(dir, f), statSync(join(root, f)).mode);
  }
  writeFileSync(join(dir, "package.json"), "{}\n");
  expect(git(dir, "init", "-q").status).toBe(0);
  for (const [k, v] of [
    ["user.name", "t"],
    ["user.email", "t@example.com"],
    ["commit.gpgsign", "false"],
  ] as const)
    expect(git(dir, "config", k, v).status).toBe(0);
  expect(git(dir, "add", "-A").status).toBe(0);
  expect(git(dir, "commit", "-q", "-m", "host").status).toBe(0);
  const stubs = tempDir("guard-git-smoke-stubs-");
  for (const name of ["claude", "typescript-language-server"]) {
    writeFileSync(join(stubs, name), "#!/bin/sh\nexit 0\n");
    chmodSync(join(stubs, name), 0o755);
  }
  writeFileSync(join(stubs, "bun"), '#!/bin/sh\ndirname "$0"\n');
  chmodSync(join(stubs, "bun"), 0o755);
  const setup = spawnSync("bash", [join(dir, "scripts/setup-claude.sh")], {
    cwd: dir,
    env: testEnv({ PATH: `${stubs}${delimiter}${process.env["PATH"]}` }),
    encoding: "utf8",
  });
  expect(setup.status, setup.stderr).toBe(0);
  return dir;
}

/** The repository setUpHostRepo makes, built once; tests only copy it. */
const shared: {
  host: string;
  /** Set once the setup has finished. */
  state?: string[];
} = { host: "" };

/** The refs, config and working tree of the shared repository. */
const sharedState = (): string[] =>
  [
    ["show-ref", "--head"],
    ["config", "--local", "--list"],
    ["status", "--porcelain", "--ignored"],
  ].map((args) => git(shared.host, ...args).stdout);

beforeAll(() => {
  shared.host = setUpHostRepo();
  shared.state = sharedState();
}, 30_000);

afterAll(() => {
  try {
    if (shared.state)
      expect(sharedState(), "a test wrote to the shared repository").toEqual(
        shared.state,
      );
  } finally {
    removeTempDirs();
  }
});

/** A copy of the set-up host for one test, its index refreshed so that git reads no file in it as modified. */
function hostRepo(): string {
  const dir = tempDir("guard-git-smoke-");
  cpSync(shared.host, dir, { recursive: true });
  expect(git(dir, "update-index", "--refresh").status).toBe(0);
  return dir;
}

function claudeHook(dir: string, command: string) {
  return spawnSync("sh", ["-c", PRE_TOOL_USE], {
    cwd: dir,
    env: testEnv({ HOME: process.env["HOME"], CLAUDE_PROJECT_DIR: dir }),
    input: JSON.stringify({ tool_input: { command } }),
    encoding: "utf8",
  });
}

describe("the host runs guard-git from the subtree", () => {
  it("[SCHEMA-007] settings, setup and the host scripts name guard-git/", () => {
    expect(PRE_TOOL_USE).toContain(
      '"${CLAUDE_PROJECT_DIR}/guard-git/guard-git.mjs"',
    );
    expect(PRE_TOOL_USE).not.toContain(".claude/hooks/guard-git.mjs");
    expect(read("scripts/setup-claude.sh")).toContain(
      "config core.hooksPath guard-git/githooks",
    );
    expect(read("scripts/repo-guard.mjs")).toContain(
      'import("../guard-git/forbidden.mjs")',
    );
    expect(read("scripts/cli.mjs")).toContain('from "../guard-git/log.mjs"');
    expect(read("scripts/cli.d.mts")).toContain(
      'from "../guard-git/log.d.mts"',
    );
  });

  it("[SCHEMA-007] a commit that stages a PDF is refused, and so are the commands that would get around the hooks", () => {
    const dir = hostRepo();
    expect(git(dir, "config", "--get", "core.hooksPath").stdout).toBe(
      "guard-git/githooks\n",
    );
    writeFileSync(join(dir, "x.pdf"), "%PDF\n");
    expect(git(dir, "add", "-f", "x.pdf").status).toBe(0);
    const commit = git(dir, "commit", "-m", "pdf");
    expect(commit.status).not.toBe(0);
    expect(commit.stderr).toEqual('ERROR forbidden file is staged: "x.pdf"\n');
    expect(git(dir, "rev-list", "--count", "HEAD").stdout).toBe("1\n");
    expect(claudeHook(dir, "git status").status).toBe(0);
  });

  it.each([
    [
      "git add x.pdf",
      'Blocked by guard-git/guard-git.mjs: source PDFs / raw extraction output must never be committed: "x.pdf"\n',
    ],
    [
      "git commit -n -m x",
      "Blocked by guard-git/guard-git.mjs: `git commit --no-verify` and `-n` are not allowed: they skip the pre-commit hook that refuses PDFs and raw/ output.\n",
    ],
  ])("[SCHEMA-007] the Claude hook refuses %s", (command, stderr) => {
    const result = claudeHook(hostRepo(), command);
    expect(result.status).toBe(2);
    expect(result.stderr).toEqual(stderr);
  });

  it("[SCHEMA-007] a package.json script named scripts/repo-guard.mjs does not stand in for the deleted guard", () => {
    const dir = hostRepo();
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { "scripts/repo-guard.mjs": "exit 0" } }),
    );
    rmSync(join(dir, "scripts/repo-guard.mjs"));
    writeFileSync(join(dir, "x.pdf"), "%PDF\n");
    expect(git(dir, "add", "-f", "x.pdf", "package.json").status).toBe(0);
    const commit = git(dir, "commit", "-m", "pdf");
    expect(commit.status).not.toBe(0);
    expect(git(dir, "rev-list", "--count", "HEAD").stdout).toBe("1\n");
  });

  it("[SCHEMA-007] the reference-transaction hook runs this repository's repo-guard and aborts a branch move to a commit that adds a PDF", () => {
    const dir = hostRepo();
    expect(git(dir, "checkout", "-q", "--detach").status).toBe(0);
    writeFileSync(join(dir, "x.pdf"), "%PDF\n");
    expect(git(dir, "add", "-f", "x.pdf").status).toBe(0);
    const commit = git(
      dir,
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "-q",
      "-m",
      "pdf",
    );
    expect(commit.status, commit.stderr).toBe(0);
    const pdf = git(dir, "rev-parse", "HEAD").stdout.trim();
    expect(git(dir, "checkout", "-q", "-").status).toBe(0);

    const move = git(dir, "branch", "moved", pdf);
    expect(move.status).not.toBe(0);
    expect(move.stderr.split("\n")).toContainEqual(
      `ERROR forbidden file in commit ${pdf}: "x.pdf"`,
    );
    expect(
      git(dir, "rev-parse", "--verify", "-q", "refs/heads/moved").status,
    ).not.toBe(0);
  });
});
