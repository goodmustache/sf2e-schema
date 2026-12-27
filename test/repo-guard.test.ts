// The repository guard: no source PDF or raw/ output is tracked, staged or added by a commit (SCHEMA-006, SCHEMA-007).
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { escapeForLog } from "../scripts/cli.mjs";
import { loadGuardGit, missingNoticeErrors } from "../scripts/repo-guard.mjs";
import { testEnv } from "./helpers/env.js";
import { gitWrapper } from "./helpers/git-wrapper.js";
import {
  BAD_SHAS,
  removeTempDirs,
  root as REPO,
  tempDir,
} from "./helpers/workflow.js";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const HOSTILE_NAME = "x\n::error::pwn";
const IDENTITY = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

/** Creates a temp directory populated with `files` (relative path -> contents). */
function tempTree(files: Record<string, string>): string {
  const dir = tempDir("repo-guard-");
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), contents);
  }
  return dir;
}

const dirs: string[] = [];
afterAll(() => {
  removeTempDirs();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** The notice texts T REPO-002 lists; repo-guard fails when LEGAL.md lacks any. */
const REQUIRED_NOTICES = [
  "uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo\x27s Community Use Policy (paizo.com/licenses/communityuse)",
  "We are expressly prohibited from charging you to use or access this content.",
  "is not published, endorsed, or specifically approved by Paizo.",
  "is an unofficial, free, non-commercial community project. It is not affiliated with Paizo Inc. It does not use Paizo\x27s trade dress, logos, or artwork.",
  "This product is licensed under the ORC License located at the Library of Congress at TX 9-307-067",
  "Reserved Material",
  "Expressly Designated Licensed Material",
  "**Free.** Access to this project is and will remain free of charge",
  "Game mechanics in this repository, whether reproduced, paraphrased or summarized",
];

describe("repository hygiene", () => {
  /** A git repository with the legal notices and `files` tracked. */
  function guarded(files: Record<string, string>): string {
    const dir = tempTree(files);
    for (const f of ["LICENSE", "NOTICE", "LEGAL.md"])
      copyFileSync(join(REPO, f), join(dir, f));
    execFileSync("git", ["init", "-q"], { cwd: dir, env: testEnv() });
    // Ignore the user's global excludes so a forbidden file is really tracked.
    execFileSync("git", ["-c", "core.excludesFile=/dev/null", "add", "-A"], {
      cwd: dir,
      env: testEnv(),
    });
    return dir;
  }

  it("[SCHEMA-006] repo-guard passes on a repository with only allowed files", () => {
    const dir = guarded({ "proto/a.proto": "x" });
    const res = spawnSync(
      process.execPath,
      ["--no-env-file", join(REPO, "scripts/repo-guard.mjs")],
      { cwd: dir, encoding: "utf8", env: testEnv() },
    );
    expect(res).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
  });

  it.each(REQUIRED_NOTICES)(
    "[SCHEMA-013] repo-guard fails when LEGAL.md lacks the notice line %j",
    (notice) => {
      const dir = guarded({ "proto/a.proto": "x" });
      const legal = join(dir, "LEGAL.md");
      expect(readFileSync(legal, "utf8")).toContain(notice);
      writeFileSync(legal, readFileSync(legal, "utf8").replaceAll(notice, ""));
      const res = spawnSync(
        process.execPath,
        ["--no-env-file", join(REPO, "scripts/repo-guard.mjs")],
        { cwd: dir, encoding: "utf8", env: testEnv() },
      );
      expect(res.status).toBe(1);
      expect(res.stdout).toBe(
        `ERROR LEGAL.md is missing required notice text: ${escapeForLog(notice)}\n`,
      );
    },
  );

  it("[SCHEMA-013] repo-guard prints a missing notice with control characters escaped", async () => {
    // No notice in LEGAL.md contains such a character, so only a notice list of its own can tell escaped from raw output.
    await loadGuardGit();
    const notice = "bad\u001b[31m\nnotice";
    const errors = missingNoticeErrors("", [notice]);
    expect(errors).toEqual([
      `LEGAL.md is missing required notice text: ${escapeForLog(notice)}`,
    ]);
    expect(errors[0]).not.toContain("\u001b");
    expect(errors[0]).not.toContain("\n");
  });

  it.each(["book.pdf", "raw/extract.txt"])(
    "[SCHEMA-006] repo-guard fails when a PDF or raw/ file is tracked (%j)",
    (bad) => {
      const dir = guarded({ [bad]: "x" });
      const res = spawnSync(
        process.execPath,
        ["--no-env-file", join(REPO, "scripts/repo-guard.mjs")],
        { cwd: dir, encoding: "utf8", env: testEnv() },
      );
      expect(res).toMatchObject({
        status: 1,
        stdout: `ERROR forbidden file is tracked: ${JSON.stringify(bad)}\n`,
        stderr: "",
      });
    },
  );

  it("[SCHEMA-006] repo-guard reads paths relative to the directory it runs in within GIT_WORK_TREE", () => {
    // Kills ls-files --full-name (paths relative to the top) and dropping GIT_DIR or GIT_WORK_TREE from git's environment.
    const dir = guarded({ "sub/y.pdf": "x", "x.pdf": "x" });
    // The legal checks read the directory it runs in, so the notices are copied there too.
    for (const f of ["LICENSE", "NOTICE", "LEGAL.md"])
      copyFileSync(join(REPO, f), join(dir, "sub", f));
    // The git dir lives outside the work tree, so repo-guard finds the repository only through GIT_DIR.
    const gitDir = join(tempDir("repo-guard-gitdir-"), "repo.git");
    cpSync(join(dir, ".git"), gitDir, { recursive: true });
    rmSync(join(dir, ".git"), { recursive: true });
    const res = spawnSync(
      process.execPath,
      ["--no-env-file", join(REPO, "scripts/repo-guard.mjs")],
      {
        cwd: join(dir, "sub"),
        encoding: "utf8",
        env: testEnv({ GIT_DIR: gitDir, GIT_WORK_TREE: dir }),
      },
    );
    expect(res).toMatchObject({
      status: 1,
      stdout: 'ERROR forbidden file is tracked: "y.pdf"\n',
      stderr: "",
    });
  });

  /** A git repository (no legal notices) with `files` written and `staged` staged, ignoring PDFs and raw/ as this repository does. */
  function staging(files: Record<string, string>, ...staged: string[]): string {
    const dir = tempTree({ ".gitignore": "*.pdf\nraw/\n", ...files });
    execFileSync("git", ["init", "-q"], { cwd: dir, env: testEnv() });
    if (staged.length)
      execFileSync("git", ["add", "-f", "--", ...staged], {
        cwd: dir,
        env: testEnv(),
      });
    return dir;
  }
  const staged = (cwd: string) =>
    spawnSync(
      process.execPath,
      ["--no-env-file", join(REPO, "scripts/repo-guard.mjs"), "--staged"],
      { cwd, encoding: "utf8", env: testEnv() },
    );

  it("[SCHEMA-007] repo-guard --staged passes with only allowed files staged, and runs no legal checks", () => {
    // Kills running the legal checks in --staged mode: the repository has no LICENSE, NOTICE or LEGAL.md.
    const dir = staging(
      { "notes.txt": "x", "raw.txt": "x", "a/rawx/b.txt": "x" },
      "notes.txt",
      "raw.txt",
      "a/rawx/b.txt",
    );
    expect(staged(dir)).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
  });

  it("[SCHEMA-007] repo-guard --staged fails on each staged PDF or raw/ path, printed escaped", () => {
    // Kills checking the tracked files instead of the staged ones (nothing is committed) and printing paths raw.
    const pdf = `${HOSTILE_NAME}.PDF`;
    const dir = staging(
      { [pdf]: "x", "raw/x.json": "x", "a/raw/y.txt": "x", "notes.txt": "x" },
      pdf,
      "raw/x.json",
      "a/raw/y.txt",
      "notes.txt",
    );
    const out = ["a/raw/y.txt", "raw/x.json", pdf]
      .sort()
      .map((f) => `ERROR forbidden file is staged: ${escapeForLog(f)}\n`)
      .join("");
    expect(staged(dir)).toMatchObject({ status: 1, stdout: out, stderr: "" });
  });

  it("[SCHEMA-007] repo-guard --staged checks a file renamed or copied into a forbidden path", () => {
    // Kills leaving R out of --diff-filter: git lists a rename under its new path only with R.
    const dir = staging({ "notes.txt": "same text\n".repeat(20) }, "notes.txt");
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "commit",
        "-q",
        "-m",
        "x",
      ],
      { cwd: dir, env: testEnv() },
    );
    execFileSync("git", ["mv", "notes.txt", "book.pdf"], {
      cwd: dir,
      env: testEnv(),
    });
    expect(staged(dir)).toMatchObject({
      status: 1,
      stdout: `ERROR forbidden file is staged: "book.pdf"\n`,
      stderr: "",
    });
    const copies = spawnSync(
      process.execPath,
      ["--no-env-file", join(REPO, "scripts/repo-guard.mjs"), "--staged"],
      {
        cwd: dir,
        encoding: "utf8",
        env: testEnv({
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "diff.renames",
          GIT_CONFIG_VALUE_0: "copies",
        }),
      },
    );
    expect(copies).toMatchObject({
      status: 1,
      stdout: `ERROR forbidden file is staged: "book.pdf"\n`,
      stderr: "",
    });
  });

  it("[SCHEMA-007] repo-guard --staged ignores a deleted forbidden path", () => {
    // Kills dropping --diff-filter: removing a tracked PDF is the fix, so it must not block the commit.
    const dir = staging({ "old.pdf": "x" }, "old.pdf");
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "commit",
        "-q",
        "-m",
        "x",
      ],
      { cwd: dir, env: testEnv() },
    );
    execFileSync("git", ["rm", "-q", "--cached", "old.pdf"], {
      cwd: dir,
      env: testEnv(),
    });
    expect(staged(dir)).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
  });

  it("[SCHEMA-007] repo-guard --staged fails when git fails, with git's output escaped", () => {
    // Kills treating a failed git diff as nothing staged.
    const res = staged(tempTree({ "a.txt": "x" }));
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toMatch(
      /^repo-guard: git diff --cached failed: "exit \d+"$/m,
    );
    for (const line of res.stderr.split("\n").filter(Boolean))
      expect(line).toMatch(
        /^repo-guard: "|^repo-guard: git diff --cached failed: "/,
      );
  });

  it("[SCHEMA-007] repo-guard --staged checks raw/ in any case", () => {
    // Kills matching raw/ case-sensitively.
    const dir = staging(
      { "d/RAW/out.txt": "x", "Raw/a.txt": "x" },
      "d/RAW/out.txt",
      "Raw/a.txt",
    );
    const out = ["Raw/a.txt", "d/RAW/out.txt"]
      .map((f) => `ERROR forbidden file is staged: ${JSON.stringify(f)}\n`)
      .join("");
    expect(staged(dir)).toMatchObject({ status: 1, stdout: out, stderr: "" });
  });

  it("[SCHEMA-007] [RELEASE-006] repo-guard --staged reads the index and repository that GIT_INDEX_FILE and GIT_DIR name", () => {
    // Kills leaving GIT_INDEX_FILE or GIT_DIR out of git's env: `git commit <paths>` stages into a temporary index.
    const dir = staging({ "book.pdf": "x", "notes.txt": "x" }, "notes.txt");
    const index = join(tempDir("repo-guard-index-"), "index");
    execFileSync("git", ["add", "-f", "--", "book.pdf"], {
      cwd: dir,
      env: testEnv({ GIT_INDEX_FILE: index }),
    });
    expect(staged(dir)).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
    const out = `ERROR forbidden file is staged: "book.pdf"\n`;
    const run = (cwd: string, env: Record<string, string>) =>
      spawnSync(
        process.execPath,
        ["--no-env-file", join(REPO, "scripts/repo-guard.mjs"), "--staged"],
        { cwd, encoding: "utf8", env: testEnv(env) },
      );
    expect(run(dir, { GIT_INDEX_FILE: index })).toMatchObject({
      status: 1,
      stdout: out,
      stderr: "",
    });
    expect(
      run(tempDir("repo-guard-elsewhere-"), {
        GIT_DIR: join(dir, ".git"),
        GIT_WORK_TREE: dir,
        GIT_INDEX_FILE: index,
      }),
    ).toMatchObject({ status: 1, stdout: out, stderr: "" });
  });

  it("[RELEASE-006] gives each git call exactly PATH, HOME, the GIT_DIR, GIT_INDEX_FILE and GIT_WORK_TREE it was given, and GIT_NO_REPLACE_OBJECTS", () => {
    // Kills passing git the whole environment: SECRET and the test's git configuration variables must not reach it.
    const dir = staging({ "notes.txt": "x" }, "notes.txt");
    const w = gitWrapper(dirs);
    const guard = (
      cwd: string,
      args: string[],
      extra: Record<string, string> = {},
    ) =>
      spawnSync(
        process.execPath,
        ["--no-env-file", join(REPO, "scripts/repo-guard.mjs"), ...args],
        {
          cwd,
          encoding: "utf8",
          env: testEnv({
            PATH: w.path,
            HOME: tempDir("repo-guard-home-"),
            SECRET: "s",
            ...extra,
          }),
        },
      );
    const hook = {
      GIT_DIR: join(dir, ".git"),
      GIT_INDEX_FILE: join(dir, ".git/index"),
      GIT_WORK_TREE: dir,
    };
    expect(
      guard(tempDir("repo-guard-elsewhere-"), ["--staged"], hook),
    ).toMatchObject({ status: 0, stdout: "repo-guard: ok\n", stderr: "" });
    const withHook = w.calls();
    expect(withHook.length).toBeGreaterThan(0);
    expect(withHook.map((c) => c.env)).toEqual(
      withHook.map(() => [
        "GIT_DIR",
        "GIT_INDEX_FILE",
        "GIT_NO_REPLACE_OBJECTS",
        "GIT_WORK_TREE",
        "HOME",
        "PATH",
      ]),
    );
    expect(guard(dir, ["--staged"])).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
    const { dir: repo, sha } = history([
      ["b", "echo x > notes.txt && git add notes.txt"],
    ]);
    expect(guard(repo, ["--commits", sha["b"]])).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
    const plain = w.calls().slice(withHook.length);
    expect(plain.map((c) => c.argv[0])).toEqual(
      expect.arrayContaining(["diff", "rev-list"]),
    );
    expect(plain.map((c) => c.env)).toEqual(
      plain.map(() => ["GIT_NO_REPLACE_OBJECTS", "HOME", "PATH"]),
    );
  });

  /** A repository whose commits are made by `steps`, without hooks; returns each commit's SHA by name. */
  function history(steps: [string, string][]): {
    dir: string;
    sha: Record<string, string>;
  } {
    const dir = tempTree({});
    execFileSync("git", ["init", "-q", "-b", "main"], {
      cwd: dir,
      env: testEnv(),
    });
    const sha: Record<string, string> = {};
    for (const [name, script] of steps) {
      execFileSync(
        "sh",
        ["-c", `${script} && git commit -q --allow-empty -m ${name}`],
        { cwd: dir, env: testEnv(IDENTITY) },
      );
      sha[name] = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: dir,
        env: testEnv(),
        encoding: "utf8",
      }).trim();
    }
    return { dir, sha };
  }
  const commits = (cwd: string, ...args: string[]) =>
    spawnSync(
      process.execPath,
      [
        "--no-env-file",
        join(REPO, "scripts/repo-guard.mjs"),
        "--commits",
        ...args,
      ],
      { cwd, encoding: "utf8", env: testEnv() },
    );
  const inCommit = (sha: string | undefined, f: string) =>
    `ERROR forbidden file in commit ${sha}: ${escapeForLog(f)}\n`;

  it("[SCHEMA-006] repo-guard --commits finds a PDF added in one commit and deleted in the next", () => {
    // Kills checking only the tip's tree, and dropping --diff-filter (the deletion would be reported too).
    const { dir, sha } = history([
      ["a", "echo x > notes.txt && git add notes.txt"],
      ["b", "echo x > book.pdf && git add -f book.pdf"],
      ["c", "git rm -q book.pdf"],
    ]);
    expect(commits(dir, sha["c"])).toMatchObject({
      status: 1,
      stdout: inCommit(sha["b"], "book.pdf"),
      stderr: "",
    });
    expect(commits(dir, `${sha["a"]}..${sha["c"]}`)).toMatchObject({
      status: 1,
      stdout: inCommit(sha["b"], "book.pdf"),
      stderr: "",
    });
    expect(commits(dir, `${sha["b"]}..${sha["c"]}`)).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
  });

  it("[SCHEMA-006] repo-guard --commits checks the root commit and paths in subdirectories, printed escaped", () => {
    // Kills dropping --root (the root commit would list nothing), dropping -r (only `sub` would be listed) and printing paths raw.
    const pdf = `${HOSTILE_NAME}.PdF`;
    const { dir, sha } = history([
      [
        "a",
        `mkdir -p sub/RAW && echo x > sub/RAW/y.json && echo x > '${pdf}' && git add -f .`,
      ],
    ]);
    expect(commits(dir, sha["a"])).toMatchObject({
      status: 1,
      stdout: inCommit(sha["a"], "sub/RAW/y.json") + inCommit(sha["a"], pdf),
      stderr: "",
    });
  });

  it("[SCHEMA-006] repo-guard --commits checks what a merge commit adds against each parent", () => {
    // Kills dropping -m: without it, diff-tree lists nothing for a merge.
    const { dir, sha } = history([
      ["a", "echo x > a.txt && git add a.txt"],
      ["side", "git checkout -q -b side && echo x > b.txt && git add b.txt"],
      ["main", "git checkout -q main && echo x > c.txt && git add c.txt"],
      [
        "merge",
        "git merge -q --no-commit side; echo x > m.pdf && git add -f m.pdf",
      ],
    ]);
    expect(
      commits(dir, sha["merge"], "--not", sha["side"], sha["main"]),
    ).toMatchObject({
      status: 1,
      stdout: inCommit(sha["merge"], "m.pdf"),
      stderr: "",
    });
  });

  it("[SCHEMA-006] repo-guard --commits leaves out commits on a branch or a tag", () => {
    // Kills dropping the revisions after the first: the reference-transaction hook passes --not --branches.
    const { dir, sha } = history([
      ["a", "echo x > a.pdf && git add -f a.pdf"],
      ["b", "echo x > b.txt && git add b.txt"],
    ]);
    execFileSync("git", ["tag", "t", sha["a"]], { cwd: dir, env: testEnv() });
    expect(commits(dir, sha["b"], "--not", "--tags")).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
    expect(commits(dir, sha["b"], "--not", "--branches")).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
  });

  it("[SCHEMA-006] repo-guard --commits ignores replace refs", () => {
    // `git replace b a` would make rev-list and diff-tree read a in b's place; kills honouring refs/replace.
    const { dir, sha } = history([
      ["a", "echo x > a.txt && git add a.txt"],
      ["b", "echo x > b.pdf && git add -f b.pdf"],
    ]);
    execFileSync("git", ["replace", sha["b"], sha["a"]], {
      cwd: dir,
      env: testEnv(),
    });
    expect(commits(dir, sha["b"])).toMatchObject({
      status: 1,
      stdout: inCommit(sha["b"], "b.pdf"),
      stderr: "",
    });
  });

  it.each<[string, string[]]>([
    ["no commit", []],
    ["only options", ["--not", "--branches"]],
    ["a branch name", ["main"]],
    ["HEAD", ["HEAD"]],
    ["another option", ["--all"]],
    ["a symmetric range", [`${"a".repeat(40)}...${"b".repeat(40)}`]],
    ["a short range", ["abc..def"]],
    ...BAD_SHAS.map(([name, value]): [string, string[]] => [name, [value]]),
    ...BAD_SHAS.map(([name, value]): [string, string[]] => [
      `${name} in a range`,
      [`${"a".repeat(40)}..${value}`],
    ]),
  ])(
    "[SCHEMA-006] repo-guard --commits refuses %s, printed escaped",
    (_name, args) => {
      // Kills passing an unchecked argument to git rev-list, where it could be an option or a ref.
      const { dir } = history([["a", "true"]]);
      const res = commits(dir, ...args);
      expect(res.status).toBe(1);
      expect(res.stdout).toBe("");
      const bad = args.find(
        (a) => !["--not", "--branches", "--tags"].includes(a),
      );
      expect(res.stderr).toBe(
        bad === undefined
          ? "repo-guard: --commits needs a commit\n"
          : `repo-guard: --commits takes full SHAs, A..B of full SHAs, --not, --branches and --tags, not ${escapeForLog(bad)}\n`,
      );
    },
  );

  it("[SCHEMA-006] repo-guard --commits fails when git fails", () => {
    // Kills treating a failed rev-list as no commits.
    const { dir } = history([["a", "true"]]);
    const res = commits(dir, "a".repeat(40));
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toMatch(
      /^repo-guard: git rev-list failed: "exit \d+"$/m,
    );
  });

  it("[SCHEMA-007] repo-guard refuses an argument it doesn't know, printed escaped", () => {
    const res = spawnSync(
      process.execPath,
      [
        "--no-env-file",
        join(REPO, "scripts/repo-guard.mjs"),
        "--stage\n::error::x",
      ],
      { cwd: staging({}), encoding: "utf8", env: testEnv() },
    );
    expect(res).toMatchObject({
      status: 1,
      stdout: "",
      stderr: `repo-guard: unknown argument ${escapeForLog("--stage\n::error::x")}\n`,
    });
  });
});

describe("repo-guard without a usable guard-git/ [SCHEMA-007]", () => {
  /** A repository holding a copy of scripts/ and, when `forbidden` is given, a guard-git/forbidden.mjs with that text. */
  function withoutGuardGit(forbidden?: string): string {
    const dir = tempDir("repo-guard-nogit-");
    cpSync(join(REPO, "scripts"), join(dir, "scripts"), { recursive: true });
    if (forbidden !== undefined) {
      mkdirSync(join(dir, "guard-git"));
      writeFileSync(join(dir, "guard-git/forbidden.mjs"), forbidden);
    }
    execFileSync("git", ["init", "-q"], { cwd: dir, env: testEnv() });
    return dir;
  }

  const run = (dir: string) =>
    spawnSync(
      process.execPath,
      ["--no-env-file", join(dir, "scripts/repo-guard.mjs"), "--staged"],
      { cwd: dir, encoding: "utf8", env: testEnv() },
    );

  it("[SCHEMA-007] a missing guard-git/ fails in one line, with nothing on stdout", () => {
    const res = run(withoutGuardGit());
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toMatch(
      /^repo-guard: guard-git\/ is missing or incomplete: [\x20-\x7e]+\n$/,
    );
  });

  it("[SCHEMA-007] a guard-git/forbidden.mjs that throws fails in one line, escaped without escapeForLog", () => {
    const res = run(
      withoutGuardGit('throw new Error("boom\\n::error::x \\u00e9");\n'),
    );
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toBe(
      "repo-guard: guard-git/ is missing or incomplete: boom?::error::x ??\n",
    );
  });

  it("[SCHEMA-007] the local escape writes # as ?, so no ##[ reaches stderr", () => {
    const res = run(withoutGuardGit('throw new Error("x ##[warning]y");\n'));
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toBe(
      "repo-guard: guard-git/ is missing or incomplete: x ??[warning]y\n",
    );
    expect(res.stderr).not.toContain("##[");
  });

  it("[SCHEMA-007] a guard-git/forbidden.mjs without a forbidden export fails in the same line", () => {
    const res = run(withoutGuardGit("export const other = 1;\n"));
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toBe(
      "repo-guard: guard-git/ is missing or incomplete: guard-git/forbidden.mjs has no forbidden export\n",
    );
  });

  it("[SCHEMA-007] a real forbidden.mjs without log.mjs fails in one line", () => {
    const dir = withoutGuardGit();
    mkdirSync(join(dir, "guard-git"));
    cpSync(
      join(REPO, "guard-git/forbidden.mjs"),
      join(dir, "guard-git/forbidden.mjs"),
    );
    const res = run(dir);
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toMatch(
      /^repo-guard: guard-git\/ is missing or incomplete: [\x20-\x7e]+\n$/,
    );
  });

  it("[SCHEMA-007] runs as before when guard-git/ is complete", () => {
    const dir = withoutGuardGit();
    cpSync(join(REPO, "guard-git"), join(dir, "guard-git"), {
      recursive: true,
    });
    const res = run(dir);
    expect(res).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
  });
});
