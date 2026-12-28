// Tests for docs/specs/release.md: a value a script rejects is printed through escapeForLog (RELEASE-009).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { escapeForLog } from "../scripts/cli.mjs";
import {
  checkVersion,
  compareVersions,
  planPush,
} from "../scripts/release.mjs";
import { testEnv } from "./helpers/env.js";
import {
  BAD_IDS,
  BAD_SHAS,
  GOOD_IDS,
  nestedTag,
  type GitObject,
} from "./helpers/workflow.js";
import { wording } from "./helpers/wording.js";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const scripts = join(import.meta.dirname, "..", "scripts");
const HOSTILE = "\n::error::x##[error]y";
const REPORT = 'report "line" # with \\ backslash';
/** Relayed stderr is trimmed, so a hostile line has to follow text to stay on its own line. */
const RELAYED = "a\n::error::x##[error]y";
const SHA = "a".repeat(40);
const dirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const GIT_ENV = testEnv({ HOME: tempDir("log-home-") }) as Record<
  string,
  string
>;

function runScript(
  script: string,
  args: string[],
  cwd: string,
  vars: Record<string, string>,
) {
  return spawnSync(
    process.execPath,
    ["--no-env-file", join(scripts, script), ...args],
    { cwd, env: testEnv(vars), encoding: "utf8", timeout: 20000 },
  );
}

/** The run failed, printed `value` through escapeForLog, and printed no line that could start a workflow command. */
function expectEscaped(
  r: { status: number | null; stderr: string },
  value: string,
): void {
  expect(r.status, r.stderr).toBe(1);
  expect(r.stderr).toContain(escapeForLog(value));
  expect(r.stderr).not.toContain(value);
  for (const line of r.stderr.split("\n"))
    expect(line.startsWith("::"), line).toBe(false);
  expect(r.stderr).not.toContain("##[");
  expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
}

/** The run failed with a message that starts `prefix` and quotes the rest, and printed no line that could start a workflow command. */
function expectQuotedMessage(
  r: { status: number | null; stderr: string },
  prefix: string,
): void {
  expect(r.status, r.stderr).toBe(1);
  expect(r.stderr.startsWith(prefix), r.stderr).toBe(true);
  for (const line of r.stderr.split("\n"))
    expect(line.startsWith("::"), line).toBe(false);
  expect(r.stderr).not.toContain("##[");
  expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
}

/** The run failed and printed `value` through escapeForLog on a single line. */
function expectQuoted(
  r: { status: number | null; stderr: string },
  value: string,
): void {
  expect(r.status, r.stderr).toBe(1);
  expect(r.stderr).toContain(escapeForLog(value));
  expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
}

/** A non-JSON text whose parse error repeats a hostile line. */
const NOT_JSON = "x\n::error::p##[e]";

// These pin the test helper, not a requirement.
describe("wording", () => {
  const pattern = wording('release: git tag failed: "', '"');
  it.each([
    'release: git tag failed: "Executable not found in $PATH: "git""\n',
    'release: git tag failed: "a\nb"\n',
    'release: git tag failed: "a\\"\n',
  ])("between quotes, matches only an escaped string %j", (output) => {
    expect(output).not.toMatch(pattern);
  });

  it("between quotes, matches a tool's own wording as escapeForLog writes it", () => {
    expect(
      `release: git tag failed: ${escapeForLog('Executable not found in $PATH: "git"')}\n`,
    ).toMatch(pattern);
  });

  it("without a line end, matches a whole message and not a message plus more", () => {
    const thrown = wording('x failed (exit 1): "', '"', { line: false });
    expect(`x failed (exit 1): ${escapeForLog('say "hi"')}`).toMatch(thrown);
    expect('x failed (exit 1): "say "hi""').not.toMatch(thrown);
    expect('x failed (exit 1): "a"\n').not.toMatch(thrown);
  });
});

describe("parseOptions log escaping [RELEASE-009]", () => {
  const run = (...args: string[]) =>
    runScript("delta.mjs", ["plan", ...args], tempDir("log-cwd-"), {
      PATH: GIT_ENV.PATH,
    });

  it("[RELEASE-009] prints a rejected positional argument escaped", () => {
    expectEscaped(run("--event", "push", "--head", SHA, HOSTILE), HOSTILE);
  });

  it("[RELEASE-009] prints a rejected flag escaped", () => {
    expectEscaped(
      run("--event", "push", "--head", SHA, `--bogus${HOSTILE}`, "v"),
      `--bogus${HOSTILE}`,
    );
  });

  it("[RELEASE-009] prints a value that looks like a flag escaped", () => {
    expectEscaped(
      run("--event", `--${HOSTILE}`, "--head", SHA),
      `--${HOSTILE}`,
    );
  });
});

describe("delta.mjs log escaping [RELEASE-009]", () => {
  const run = (...args: string[]) =>
    runScript("delta.mjs", ["plan", ...args], tempDir("log-cwd-"), {
      PATH: GIT_ENV.PATH,
    });

  it("[RELEASE-009] prints a rejected event escaped", () => {
    expectEscaped(run("--event", HOSTILE, "--head", SHA), HOSTILE);
  });

  it("[RELEASE-009] prints a rejected head escaped", () => {
    expectEscaped(run("--event", "push", "--head", HOSTILE), HOSTILE);
  });
});

describe("GH_REPO and gh failures [RELEASE-009]", () => {
  const REPO = `o/r${HOSTILE}`;
  /** A `gh` stub that fails with status 1 and writes its argv to `calls`. */
  function stubGh(stderr: string): { dir: string; calls: string } {
    const dir = tempDir("log-gh-");
    const calls = join(dir, "calls");
    const gh = join(dir, "gh");
    writeFileSync(
      gh,
      `#!${process.execPath} --no-env-file\nrequire("node:fs").appendFileSync(${JSON.stringify(calls)}, "x\\n");\nprocess.stderr.write(${JSON.stringify(stderr)});\nprocess.exit(1);\n`,
    );
    chmodSync(gh, 0o755);
    return { dir, calls };
  }
  const noCommand = (r: { stderr: string }) => {
    for (const line of r.stderr.split("\n"))
      expect(line.startsWith("::"), line).toBe(false);
    expect(r.stderr).not.toContain("##[");
  };

  it("[RELEASE-009] delta.mjs prints the gh path of a failed call escaped", () => {
    const { dir } = stubGh("boom");
    const url = pathToFileURL(join(scripts, "delta.mjs")).href;
    const code =
      "import(process.argv[1]).then((m) => { try { m.api([process.argv[2]], process.env); } catch (e) { console.error(e.message); } });";
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", "-e", code, url, `repos/o/r${HOSTILE}/x`],
      {
        cwd: tempDir("log-cwd-"),
        encoding: "utf8",
        env: testEnv({ PATH: `${dir}${delimiter}${GIT_ENV.PATH}` }),
      },
    );
    expect(r.stderr).toContain(escapeForLog(`repos/o/r${HOSTILE}/x`));
    noCommand(r);
  });

  it("[RELEASE-009] delta.mjs prints what a failed gh writes to stderr escaped", () => {
    const { dir } = stubGh(RELAYED);
    const r = runScript(
      "delta.mjs",
      ["plan", "--event", "schedule", "--head", SHA],
      tempDir("log-cwd-"),
      {
        PATH: `${dir}${delimiter}${GIT_ENV.PATH}`,
        GH_REPO: "o/r",
        GH_TOKEN: "t",
      },
    );
    expectEscaped(r, RELAYED);
    expect(r.stderr).toContain(
      `delta: gh api ${escapeForLog("repos/o/r/git/ref/tags/delta")} failed (exit 1): `,
    );
  });

  it("[RELEASE-009] delta.mjs rejects a malformed GH_REPO before calling gh", () => {
    const { dir, calls } = stubGh("boom");
    const r = runScript(
      "delta.mjs",
      ["plan", "--event", "schedule", "--head", SHA],
      tempDir("log-cwd-"),
      {
        PATH: `${dir}${delimiter}${GIT_ENV.PATH}`,
        GH_REPO: REPO,
        GH_TOKEN: "t",
      },
    );
    expectEscaped(r, REPO);
    expect(existsSync(calls)).toBe(false);
  });

  it("[RELEASE-009] pages.mjs rejects a malformed GH_REPO before calling gh", () => {
    const { dir, calls } = stubGh("boom");
    const r = runScript(
      "pages.mjs",
      ["--out", join(tempDir("log-out-"), "site")],
      tempDir("log-cwd-"),
      {
        PATH: `${dir}${delimiter}${GIT_ENV.PATH}`,
        GH_REPO: REPO,
        GH_TOKEN: "t",
      },
    );
    expectEscaped(r, REPO);
    expect(existsSync(calls)).toBe(false);
  });
});

describe("release.mjs log escaping [RELEASE-009]", () => {
  function repo(version: string): string {
    const dir = tempDir("log-release-");
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir, env: GIT_ENV });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "x", version }),
    );
    writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n");
    const git = (...args: string[]) =>
      spawnSync(
        "git",
        [
          "-c",
          "commit.gpgsign=false",
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.com",
          ...args,
        ],
        { cwd: dir, env: GIT_ENV },
      );
    git("add", ".");
    git("commit", "-q", "-m", "c");
    return dir;
  }
  const run = (version: string, ...args: string[]) =>
    runScript("release.mjs", ["plan", ...args], repo(version), GIT_ENV);

  it("[RELEASE-009] prints a rejected event escaped", () => {
    expectEscaped(run("1.0.0", "--event", HOSTILE), HOSTILE);
  });

  it("[RELEASE-009] prints a rejected before escaped", () => {
    expectEscaped(
      run("1.0.0", "--event", "push", "--before", HOSTILE),
      HOSTILE,
    );
  });

  it("[RELEASE-009] prints a rejected version escaped", () => {
    expectEscaped(
      run(`1.0.0${HOSTILE}`, "--event", "push", "--before", "0".repeat(40)),
      `1.0.0${HOSTILE}`,
    );
  });

  it("[RELEASE-009] prints a rejected version escaped in a manual plan", () => {
    expectEscaped(
      run(`1.0.0${HOSTILE}`, "--event", "manual"),
      `1.0.0${HOSTILE}`,
    );
  });

  it("[RELEASE-009] release.mjs prints a rejected positional argument escaped", () => {
    expectEscaped(run("1.0.0", "--event", "push", HOSTILE), HOSTILE);
  });

  it("[RELEASE-009] prints a package.json that is not JSON escaped in release:check", () => {
    const dir = tempDir("log-release-");
    writeFileSync(join(dir, "package.json"), NOT_JSON);
    expectQuotedMessage(
      runScript("release.mjs", ["check"], dir, GIT_ENV),
      'release: package.json is not valid JSON: "',
    );
  });

  it("[RELEASE-009] prints a rejected version escaped in release:check", () => {
    const dir = repo(`1.0.0${HOSTILE}`);
    expectEscaped(
      runScript("release.mjs", ["check"], dir, GIT_ENV),
      `1.0.0${HOSTILE}`,
    );
  });
});

describe("build-site.mjs log escaping [RELEASE-009]", () => {
  function root(): string {
    const dir = tempDir("log-site-");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "x", version: "1.2.3" }),
    );
    mkdirSync(join(dir, "gen", "jsonschema"), { recursive: true });
    writeFileSync(join(dir, "gen", "jsonschema", "a.json"), "{}");
    return dir;
  }
  const run = (args: string[], vars: Record<string, string> = {}) =>
    runScript("build-site.mjs", args, root(), { PATH: GIT_ENV.PATH, ...vars });
  const out = () => join(tempDir("log-out-"), "site");

  it("[RELEASE-009] build-site.mjs prints a rejected positional argument escaped", () => {
    expectEscaped(
      run(["--channel", "delta", "--commit", SHA, "--out", out(), HOSTILE]),
      HOSTILE,
    );
  });

  it("[RELEASE-009] prints a rejected channel escaped", () => {
    expectEscaped(
      run(["--channel", HOSTILE, "--commit", SHA, "--out", out()]),
      HOSTILE,
    );
  });

  it("[RELEASE-009] prints a rejected commit escaped", () => {
    expectEscaped(
      run(["--channel", "delta", "--commit", HOSTILE, "--out", out()]),
      HOSTILE,
    );
  });

  it("[RELEASE-009] prints a rejected repository escaped", () => {
    expectEscaped(
      run(["--channel", "delta", "--commit", SHA, "--out", out()], {
        GITHUB_REPOSITORY: HOSTILE,
      }),
      HOSTILE,
    );
  });

  it("[RELEASE-009] prints a file system error escaped", () => {
    const file = join(tempDir("log-out-"), `f${HOSTILE}`);
    writeFileSync(file, "x");
    const r = run([
      "--channel",
      "delta",
      "--commit",
      SHA,
      "--out",
      join(file, "site"),
    ]);
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toMatch(/^build-site: "ENOTDIR/);
    expect(r.stderr).not.toContain("::error::x##[");
    expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
  });

  it("[RELEASE-009] prints a package.json that is not JSON escaped", () => {
    const dir = tempDir("log-site-");
    writeFileSync(join(dir, "package.json"), `abc${HOSTILE}`);
    const r = runScript(
      "build-site.mjs",
      ["--channel", "delta", "--commit", SHA, "--out", out()],
      dir,
      { PATH: GIT_ENV.PATH },
    );
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toMatch(/^build-site: package\.json is not valid JSON: "/);
    expect(r.stderr).not.toContain("##[");
    for (const line of r.stderr.split("\n"))
      expect(line.startsWith("::"), line).toBe(false);
    expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
  });

  it("[RELEASE-009] prints a rejected output directory escaped", () => {
    const busy = join(tempDir("log-out-"), `busy${HOSTILE}`);
    mkdirSync(busy);
    writeFileSync(join(busy, "f"), "x");
    expectEscaped(
      run(["--channel", "delta", "--commit", SHA, "--out", busy]),
      busy,
    );
  });
});

describe("pages.mjs log escaping [RELEASE-009]", () => {
  function run(args: string[], repo: string) {
    const stub = tempDir("log-gh-");
    const gh = join(stub, "gh");
    writeFileSync(
      gh,
      `#!${process.execPath} --no-env-file\nprocess.stderr.write("gh: Not Found (HTTP 404)\\n");\nprocess.exit(1);\n`,
    );
    chmodSync(gh, 0o755);
    return runScript("pages.mjs", args, tempDir("log-cwd-"), {
      PATH: `${stub}${delimiter}${GIT_ENV.PATH}`,
      GH_REPO: repo,
      GH_TOKEN: "t",
    });
  }

  it("[RELEASE-009] pages.mjs prints a rejected positional argument escaped", () => {
    expectEscaped(
      run(["--out", join(tempDir("log-out-"), "site"), HOSTILE], "o/r"),
      HOSTILE,
    );
  });

  it("[RELEASE-009] prints a missing repository through escapeForLog", () => {
    const r = run(["--out", join(tempDir("log-out-"), "site")], "o/r");
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toContain(`repository ${escapeForLog("o/r")} not found`);
  });

  it("[RELEASE-009] prints a rejected output directory escaped", () => {
    const busy = join(tempDir("log-out-"), `busy${HOSTILE}`);
    mkdirSync(busy);
    writeFileSync(join(busy, "f"), "x");
    expectEscaped(run(["--out", busy], "o/r"), busy);
  });
});

describe("relayed git stderr and repo-guard [RELEASE-009]", () => {
  /** A `git` stub that fails `failing` subcommands with RELAYED on stderr and succeeds (empty) otherwise. */
  function stubGit(failing: Record<string, number>): string {
    const stub = tempDir("log-git-");
    const git = join(stub, "git");
    const script = `#!${process.execPath} --no-env-file\nconst f = ${JSON.stringify(failing)};\nconst c = f[process.argv[2]];\nif (c === undefined) process.exit(0);\nprocess.stderr.write(${JSON.stringify(RELAYED)} + "\\n");\nprocess.exit(c);\n`;
    writeFileSync(git, script);
    chmodSync(git, 0o755);
    return stub;
  }
  function repo(): string {
    const dir = tempDir("log-rel-");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "x", version: "1.0.0" }),
    );
    writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n");
    return dir;
  }
  const run = (failing: Record<string, number>, args: string[]) =>
    runScript("release.mjs", args, repo(), {
      PATH: `${stubGit(failing)}${delimiter}${GIT_ENV.PATH}`,
    });
  const expectRelayed = (r: { status: number | null; stderr: string }) => {
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toContain(escapeForLog(RELAYED));
    for (const line of r.stderr.split("\n"))
      expect(line.startsWith("::"), line).toBe(false);
    expect(r.stderr).not.toContain("##[");
  };

  it("[RELEASE-009] release.mjs prints a failed git tag escaped", () => {
    expectRelayed(run({ tag: 2 }, ["check"]));
  });

  it("[RELEASE-009] release.mjs prints a failed git merge-base escaped", () => {
    const r = run({ "merge-base": 2 }, [
      "plan",
      "--event",
      "push",
      "--before",
      SHA,
    ]);
    expectRelayed(r);
    expect(r.stderr).toContain(
      `git merge-base failed for before ${escapeForLog(SHA)}: `,
    );
  });

  it("[RELEASE-009] release.mjs prints a failed git rev-parse escaped", () => {
    expectRelayed(
      run({ "rev-parse": 2 }, [
        "plan",
        "--event",
        "push",
        "--before",
        "0".repeat(40),
      ]),
    );
  });

  it("[RELEASE-009] repo-guard prints a forbidden tracked path escaped", () => {
    const dir = tempDir("log-guard-");
    const file = `a${HOSTILE}.pdf`;
    const env = { ...GIT_ENV };
    spawnSync("git", ["init", "-q"], { cwd: dir, env });
    writeFileSync(join(dir, file), "x");
    spawnSync("git", ["add", "-f", "."], { cwd: dir, env });
    const r = runScript("repo-guard.mjs", [], dir, { PATH: GIT_ENV.PATH });
    expect(r.status).toBe(1);
    expect(r.stderr + r.stdout).toContain(
      `forbidden file is tracked: ${escapeForLog(file)}`,
    );
    for (const line of (r.stderr + r.stdout).split("\n"))
      expect(line.startsWith("::"), line).toBe(false);
    expect(r.stderr + r.stdout).not.toContain("##[");
  });

  it("[RELEASE-009] repo-guard prints a failed git ls-files escaped", () => {
    const r = runScript("repo-guard.mjs", [], tempDir("log-guard-"), {
      PATH: `${stubGit({ "ls-files": 2 })}${delimiter}${GIT_ENV.PATH}`,
    });
    expect(r.status).toBe(1);
    expect(r.stderr + r.stdout).toContain(escapeForLog(RELAYED));
    for (const line of (r.stderr + r.stdout).split("\n"))
      expect(line.startsWith("::"), line).toBe(false);
    expect(r.stderr + r.stdout).not.toContain("##[");
  });
});

const LEGAL_NOTICES = [
  "uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo's Community Use Policy (paizo.com/licenses/communityuse)",
  "We are expressly prohibited from charging you to use or access this content.",
  "is not published, endorsed, or specifically approved by Paizo.",
  "is an unofficial, free, non-commercial community project. It is not affiliated with Paizo Inc. It does not use Paizo's trade dress, logos, or artwork.",
  "This product is licensed under the ORC License located at the Library of Congress at TX 9-307-067",
  "Reserved Material",
  "Expressly Designated Licensed Material",
  "**Free.** Access to this project is and will remain free of charge",
  "Game mechanics in this repository, whether reproduced, paraphrased or summarized",
];

describe("repo-guard with a git that succeeds noisily [RELEASE-009]", () => {
  it("[RELEASE-009] repo-guard prints what git writes to stderr escaped on a successful run", () => {
    const stub = tempDir("log-git-");
    writeFileSync(
      join(stub, "git"),
      `#!${process.execPath} --no-env-file\nprocess.stderr.write(${JSON.stringify(RELAYED + "\n")});\n`,
    );
    chmodSync(join(stub, "git"), 0o755);
    const dir = tempDir("log-guard-");
    for (const f of ["LICENSE", "NOTICE"]) writeFileSync(join(dir, f), "x\n");
    writeFileSync(join(dir, "LEGAL.md"), LEGAL_NOTICES.join("\n"));
    const r = runScript("repo-guard.mjs", [], dir, {
      PATH: `${stub}${delimiter}${GIT_ENV.PATH}`,
    });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stderr).toContain(escapeForLog(RELAYED));
    for (const line of (r.stdout + r.stderr).split("\n"))
      expect(line.startsWith("::"), line).toBe(false);
    expect(r.stderr).not.toContain("##[");
  });
});

describe("repo-guard with a git that fails silently [RELEASE-009]", () => {
  it("[RELEASE-009] repo-guard prints the signal, not an exit code, when git is killed", () => {
    const stub = tempDir("log-git-");
    writeFileSync(join(stub, "git"), "#!/bin/sh\nkill -TERM $$\n");
    chmodSync(join(stub, "git"), 0o755);
    const r = runScript("repo-guard.mjs", [], tempDir("log-guard-"), {
      PATH: `${stub}${delimiter}${GIT_ENV.PATH}`,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(
      /^repo-guard: git ls-files failed: "signal SIGTERM"$/m,
    );
    expect(r.stderr).not.toContain("null");
  });

  it("[RELEASE-009] repo-guard prints the error message when git writes nothing to stderr", () => {
    const stub = tempDir("log-git-");
    writeFileSync(
      join(stub, "git"),
      `#!${process.execPath} --no-env-file\nprocess.exit(2);\n`,
    );
    chmodSync(join(stub, "git"), 0o755);
    const r = runScript("repo-guard.mjs", [], tempDir("log-guard-"), {
      PATH: `${stub}${delimiter}${GIT_ENV.PATH}`,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/git ls-files failed: "exit 2"/);
  });
});

describe("buf-breaking.mjs log escaping [RELEASE-009]", () => {
  it("[RELEASE-009] buf-breaking prints its base ref escaped", () => {
    const r = runScript("buf-breaking.mjs", [], tempDir("log-cwd-"), {
      PATH: tempDir("log-bin-"),
      BUF_BREAKING_AGAINST: "main",
    });
    expect(r.stdout).toContain(
      `buf-breaking: comparing against ${escapeForLog("main")}`,
    );
  });

  it("[RELEASE-009] buf-breaking prints what buf writes to stderr escaped, and keeps its report", () => {
    const stub = tempDir("log-buf-");
    const buf = join(stub, "buf");
    writeFileSync(
      buf,
      `#!${process.execPath} --no-env-file\nprocess.stdout.write(${JSON.stringify(REPORT + "\n")});\nprocess.stderr.write(${JSON.stringify(`Failure: ${HOSTILE}\n`)});\nprocess.exit(100);\n`,
    );
    chmodSync(buf, 0o755);
    const r = runScript("buf-breaking.mjs", [], tempDir("log-cwd-"), {
      PATH: `${stub}${delimiter}${GIT_ENV.PATH}`,
      BUF_BREAKING_AGAINST: "main",
    });
    expect(r.status, r.stderr).toBe(100);
    expect(r.stdout).toBe(
      `buf-breaking: comparing against ${escapeForLog("main")}\n${REPORT}\n`,
    );
    expect(r.stderr).toContain(escapeForLog(`Failure: ${HOSTILE}`));
    expect(r.stderr).not.toContain(HOSTILE);
    for (const line of r.stderr.split("\n"))
      expect(line.startsWith("::"), line).toBe(false);
    expect(r.stderr).not.toContain("##[");
  });

  it("[RELEASE-009] buf-breaking prints what buf writes to stderr escaped on a successful run", () => {
    const stub = tempDir("log-buf-");
    const buf = join(stub, "buf");
    writeFileSync(
      buf,
      `#!${process.execPath} --no-env-file\nprocess.stderr.write(${JSON.stringify(RELAYED + "\n")});\n`,
    );
    chmodSync(buf, 0o755);
    const r = runScript("buf-breaking.mjs", [], tempDir("log-cwd-"), {
      PATH: `${stub}${delimiter}${GIT_ENV.PATH}`,
      BUF_BREAKING_AGAINST: "main",
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain(escapeForLog(RELAYED));
    for (const line of r.stderr.split("\n"))
      expect(line.startsWith("::"), line).toBe(false);
    expect(r.stderr).not.toContain("##[");
  });

  it("[RELEASE-009] buf-breaking prints a signal death escaped", () => {
    const stub = tempDir("log-buf-");
    const buf = join(stub, "buf");
    writeFileSync(buf, "#!/bin/sh\nkill -TERM $$\n");
    chmodSync(buf, 0o755);
    const r = runScript("buf-breaking.mjs", [], tempDir("log-cwd-"), {
      PATH: `${stub}${delimiter}${GIT_ENV.PATH}`,
      BUF_BREAKING_AGAINST: "main",
    });
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr).toMatch(
      /^buf-breaking: "buf was stopped by signal SIGTERM"$/m,
    );
    for (const line of (r.stdout + r.stderr).split("\n"))
      expect(line.startsWith("::"), line).toBe(false);
    expect(r.stdout + r.stderr).not.toContain("##[");
  });
});

describe("repo-guard.mjs system errors [RELEASE-009]", () => {
  it("[RELEASE-009] repo-guard.mjs prints an uncaught system error escaped, without a stack", () => {
    const dir = tempDir("log-eisdir-");
    const git = (...args: string[]) =>
      spawnSync("git", args, { cwd: dir, env: GIT_ENV, encoding: "utf8" });
    git("init", "-q");
    mkdirSync(join(dir, "LEGAL.md"));
    git("add", "-A");
    const r = runScript("repo-guard.mjs", [], dir, { PATH: GIT_ENV.PATH });
    expect(r.status, r.stdout + r.stderr).toBe(1);
    const out = r.stdout + r.stderr;
    expect(out).not.toMatch(/^\s+at /m);
    expect(out).toMatch(/^repo-guard: "EISDIR/m);
    for (const line of out.split("\n"))
      expect(line.startsWith("::"), line).toBe(false);
    expect(out).not.toContain("##[");
  });
});

describe("quoted fixed values and runtime errors [RELEASE-009]", () => {
  /** A directory without any program on it, as a PATH. */
  const emptyBin = () => tempDir("log-bin-");
  const lines = (r: { stderr: string }) => r.stderr.trimEnd().split("\n");
  /** A program on PATH, run by the current Bun whatever PATH holds. */
  function stub(name: string, body: string): string {
    const dir = tempDir("log-stub-");
    writeFileSync(
      join(dir, name),
      `#!${process.execPath} --no-env-file\n${body}\n`,
    );
    chmodSync(join(dir, name), 0o755);
    return dir;
  }
  function project(): string {
    const dir = tempDir("log-proj-");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "x", version: "1.0.0" }),
    );
    writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n");
    return dir;
  }

  describe("release.mjs messages", () => {
    it("[RELEASE-009] compareVersions quotes a malformed version", () => {
      expect(() => compareVersions(`x${HOSTILE}`, "1.0.0")).toThrow(
        new Error(`malformed version ${escapeForLog(`x${HOSTILE}`)}`),
      );
    });

    it("[RELEASE-009] checkVersion quotes the version and the latest tag", () => {
      expect(
        checkVersion({ version: "1.0.0", latest: "v2.0.0", changelog: "" }),
      ).toBe('version "1.0.0" is below the latest tag "v2.0.0"');
    });

    it("[RELEASE-009] checkVersion quotes the version of a missing changelog section", () => {
      expect(
        checkVersion({ version: "2.0.0", latest: "v1.0.0", changelog: "" }),
      ).toBe('CHANGELOG.md has no section for version "2.0.0"');
    });

    it("[RELEASE-009] planPush quotes the version of a missing changelog section when it re-releases the highest tag", () => {
      expect(() =>
        planPush({
          version: "1.0.0",
          before: "0.9.0",
          tags: ["v1.0.0"],
          merged: ["v1.0.0"],
          changelog: "",
          head: SHA,
          tagged: SHA,
        }),
      ).toThrow(new Error('CHANGELOG.md has no section for version "1.0.0"'));
    });

    it("[RELEASE-009] release.mjs quotes the before of a force-push", () => {
      const git = stub(
        "git",
        "process.exit(process.argv[2] === 'cat-file' ? 1 : 0);",
      );
      const r = runScript(
        "release.mjs",
        ["plan", "--event", "push", "--before", SHA],
        project(),
        { PATH: git },
      );
      expect(r.stderr).toContain(
        `before ${escapeForLog(SHA)} is not an ancestor of HEAD`,
      );
    });

    it("[RELEASE-009] release.mjs prints a failed tag lookup escaped", () => {
      const git = stub(
        "git",
        `if (process.argv[2] === "rev-parse" && process.argv.includes("--verify")) { process.stderr.write(${JSON.stringify(RELAYED)}); process.exit(2); }\nif (process.argv[2] === "rev-parse") process.stdout.write("${"b".repeat(40)}\\n");`,
      );
      const r = runScript(
        "release.mjs",
        ["plan", "--event", "push", "--before", "0".repeat(40)],
        project(),
        { PATH: git },
      );
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toContain(
        `git rev-parse failed for ${escapeForLog("v1.0.0")}: ${escapeForLog(RELAYED)}`,
      );
    });

    it("[RELEASE-009] release.mjs quotes the message of a git that cannot start", () => {
      const r = runScript("release.mjs", ["check"], project(), {
        PATH: emptyBin(),
      });
      expect(r.stderr).toMatch(
        /^release: git tag failed: "Executable not found in \$PATH: \\"git\\""$/m,
      );
      expect(lines(r)).toHaveLength(1);
    });

    it("[RELEASE-009] release.mjs quotes a file system error", () => {
      const dir = project();
      rmSync(join(dir, "CHANGELOG.md"));
      mkdirSync(join(dir, "CHANGELOG.md"));
      const r = runScript("release.mjs", ["plan", "--event", "manual"], dir, {
        PATH: GIT_ENV.PATH,
      });
      expect(r.stderr).toMatch(/^release: "EISDIR/m);
      expect(lines(r)).toHaveLength(1);
    });
  });

  describe("parseOptions messages", () => {
    const delta = (...args: string[]) =>
      runScript("delta.mjs", ["plan", ...args], tempDir("log-cwd-"), {
        PATH: GIT_ENV.PATH,
      });

    it("[RELEASE-009] quotes a flag given twice", () => {
      expect(delta("--event", "push", "--event", "push").stderr).toBe(
        'delta: "--event" given twice\n',
      );
    });

    it("[RELEASE-009] quotes the flag that lacks a value", () => {
      expect(delta("--event", "push", "--head").stderr).toBe(
        'delta: missing value for "--head"\n',
      );
    });

    it("[RELEASE-009] quotes the flag and the value that looks like a flag", () => {
      expect(delta("--event", "--head", "--head", SHA).stderr).toBe(
        'delta: missing value for "--event", got "--head"\n',
      );
    });
  });

  describe("programs that cannot start", () => {
    it("[RELEASE-009] buf-breaking quotes the git error of its tag lookup", () => {
      const r = runScript("buf-breaking.mjs", [], project(), {
        PATH: emptyBin(),
      });
      expect(r.stderr).toMatch(
        /^buf-breaking: git tag failed: "Executable not found in \$PATH: \\"git\\""$/m,
      );
    });

    it("[RELEASE-009] buf-breaking quotes the error of a buf that cannot start", () => {
      const r = runScript("buf-breaking.mjs", [], project(), {
        PATH: emptyBin(),
        BUF_BREAKING_AGAINST: "main",
      });
      expect(r.stderr).toMatch(
        /^buf-breaking: "Executable not found in \$PATH: \\"buf\\""$/m,
      );
    });

    it("[RELEASE-009] repo-guard quotes the error of a git that cannot start", () => {
      const r = runScript("repo-guard.mjs", [], tempDir("log-guard-"), {
        PATH: emptyBin(),
      });
      expect(r.stderr).toMatch(
        /^repo-guard: git ls-files failed: "Executable not found in \$PATH: \\"git\\""$/m,
      );
    });

    it("[RELEASE-009] delta.mjs quotes the error of a gh that cannot start", () => {
      const r = runScript(
        "delta.mjs",
        ["plan", "--event", "schedule", "--head", SHA],
        tempDir("log-cwd-"),
        { PATH: emptyBin(), GH_REPO: "o/r", GH_TOKEN: "t" },
      );
      expect(r.stderr).toMatch(
        /^delta: gh failed: "Executable not found in \$PATH: \\"gh\\""$/m,
      );
    });

    it("[RELEASE-009] delta.mjs quotes the path of a gh api output that is not JSON", () => {
      const gh = stub("gh", 'process.stdout.write("not json");');
      const r = runScript(
        "delta.mjs",
        ["plan", "--event", "schedule", "--head", SHA],
        tempDir("log-cwd-"),
        { PATH: gh, GH_REPO: "o/r", GH_TOKEN: "t" },
      );
      expect(r.stderr).toContain(
        'gh api "repos/o/r/git/ref/tags/delta" output is not valid JSON: ',
      );
    });
  });

  describe("delta.mjs", () => {
    it("[RELEASE-009] prints an asset listing that is not JSON escaped", () => {
      const gh = stub(
        "gh",
        `const a = process.argv.slice(2).join(" ");\nif (a.includes("git/ref/tags/delta")) process.stdout.write(JSON.stringify({ object: { type: "commit", sha: "${SHA}" } }));\nelse if (a.includes("releases/tags/delta")) process.stdout.write(JSON.stringify({ id: 7 }));\nelse process.stdout.write(${JSON.stringify(NOT_JSON)});`,
      );
      const r = runScript(
        "delta.mjs",
        ["plan", "--event", "schedule", "--head", SHA],
        tempDir("log-cwd-"),
        { PATH: gh, GH_REPO: "o/r", GH_TOKEN: "t" },
      );
      expectQuotedMessage(r, 'delta: the asset listing is not valid JSON: "');
    });
  });

  describe("pages.mjs", () => {
    const release = {
      tag_name: "v1.0.0",
      draft: false,
      prerelease: false,
      assets: [{ name: "site.tar.gz", state: "uploaded" }],
    };
    const gh = () =>
      stub(
        "gh",
        `const a = process.argv.slice(2).join(" ");\nif (a.includes("git/ref/tags/delta")) process.stdout.write(JSON.stringify({ object: { type: "commit", sha: "${SHA}" } }));\nelse if (a.includes("--slurp")) process.stdout.write(JSON.stringify([[${JSON.stringify(release)}]]));`,
      );
    const run = (vars: Record<string, string>) =>
      runScript(
        "pages.mjs",
        ["--out", join(tempDir("log-out-"), "site")],
        tempDir("log-cwd-"),
        { GH_REPO: "o/r", GH_TOKEN: "t", ...vars },
      );

    it("[RELEASE-009] prints a releases listing that is not JSON escaped", () => {
      const stubbed = stub(
        "gh",
        `const a = process.argv.slice(2).join(" ");\nif (a.includes("git/ref/tags/delta")) process.stdout.write(JSON.stringify({ object: { type: "commit", sha: "${SHA}" } }));\nelse process.stdout.write(${JSON.stringify(NOT_JSON)});`,
      );
      expectQuotedMessage(
        run({ PATH: stubbed }),
        'pages: the releases listing is not valid JSON: "',
      );
    });

    it("[RELEASE-009] prints what a failed gh release download writes to stderr escaped", () => {
      const stubbed = stub(
        "gh",
        `const a = process.argv.slice(2).join(" ");\nif (a.includes("git/ref/tags/delta")) process.stdout.write(JSON.stringify({ object: { type: "commit", sha: "${SHA}" } }));\nelse if (a.includes("--slurp")) process.stdout.write(JSON.stringify([[${JSON.stringify(release)}]]));\nelse { process.stderr.write(${JSON.stringify(RELAYED)}); process.exit(1); }`,
      );
      const r = run({ PATH: stubbed });
      expectEscaped(r, RELAYED);
      expect(r.stderr).toContain(
        `pages: gh ${escapeForLog("release download")} failed (exit 1): `,
      );
    });

    it("[RELEASE-009] quotes the error of a tar that cannot start", () => {
      const r = run({ PATH: gh() });
      expect(r.stderr).toMatch(
        /^pages: tar failed: "Executable not found in \$PATH: \\"tar\\""$/m,
      );
    });

    it("[RELEASE-009] prints a file system error escaped", () => {
      const r = run({
        PATH: gh(),
        TMPDIR: join(tempDir("log-tmp-"), `missing${HOSTILE}`),
      });
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toMatch(/^pages: "ENOENT/);
      expect(r.stderr).not.toContain("##[");
      for (const line of r.stderr.split("\n"))
        expect(line.startsWith("::"), line).toBe(false);
      expect(lines(r)).toHaveLength(1);
    });
  });
});

describe("values read from tool output are validated before use [RELEASE-009]", () => {
  const U = `b\u0000${HOSTILE}`;
  const asset = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    state: "uploaded",
    id: 11,
    ...extra,
  });
  const BUILD = (versionId: unknown) => [
    asset(`site-${SHA}-1-1.tar.gz`),
    asset(`sf2e-schema-${SHA}-1-1.tar.gz`),
    asset(`version-${SHA}-1-1.json`, { id: versionId }),
  ];

  /** A `gh` that logs its arguments and answers the first route whose text its arguments contain. */
  function gh(routes: [string, unknown][]): {
    path: string;
    calls: () => string;
  } {
    const dir = tempDir("log-gh-");
    const log = join(dir, "calls");
    const body = `const fs = require("node:fs");\nconst s = process.argv.slice(2).join(" ");\nfs.appendFileSync(${JSON.stringify(log)}, s + "\\n");\nconst routes = ${JSON.stringify(routes)};\nconst r = routes.find(([k]) => s.includes(k));\nif (!r) { process.stderr.write("unexpected " + s + "\\n"); process.exit(1); }\nconst v = r[1];\nprocess.stdout.write(v !== null && typeof v === "object" && Object.hasOwn(v, "raw") ? v.raw : JSON.stringify(v));`;
    writeFileSync(
      join(dir, "gh"),
      `#!${process.execPath} --no-env-file\n${body}\n`,
    );
    chmodSync(join(dir, "gh"), 0o755);
    return {
      path: dir,
      calls: () => (existsSync(log) ? readFileSync(log, "utf8") : ""),
    };
  }
  const plan = (path: string) =>
    runScript(
      "delta.mjs",
      ["plan", "--event", "schedule", "--head", SHA],
      tempDir("log-cwd-"),
      { PATH: path, GH_REPO: "o/r", GH_TOKEN: "t" },
    );
  const pages = (path: string) =>
    runScript(
      "pages.mjs",
      ["--out", join(tempDir("log-out-"), "site")],
      tempDir("log-cwd-"),
      { PATH: path, GH_REPO: "o/r", GH_TOKEN: "t" },
    );

  describe("the delta tag's object", () => {
    // pages.mjs reads the delta tag through delta.mjs's deltaCommit, so it has only the hostile-value rows, one
    // peeled tag and one refusal; the full tables run through delta.mjs.
    for (const [what, sha, scripts] of [
      [
        "a hostile sha",
        U,
        [
          ["delta.mjs", plan],
          ["pages.mjs", pages],
        ],
      ],
      ["a path", "../../x", [["delta.mjs", plan]]],
    ] as const) {
      for (const [script, run] of scripts) {
        it(`[RELEASE-009] ${script} rejects an annotated tag with ${what} before calling gh again`, () => {
          const g = gh([
            ["git/ref/tags/delta", { object: { type: "tag", sha } }],
          ]);
          (sha === U ? expectEscaped : expectQuoted)(run(g.path), sha);
          expect(g.calls()).not.toContain("git/tags/");
        });
        it(`[RELEASE-009] ${script} rejects a commit with ${what}`, () => {
          const g = gh([
            ["git/ref/tags/delta", { object: { type: "commit", sha } }],
          ]);
          (sha === U ? expectEscaped : expectQuoted)(run(g.path), sha);
        });
      }
    }

    it("[RELEASE-009] rejects an object that is neither a commit nor a tag", () => {
      const g = gh([["git/ref/tags/delta", { object: { type: U, sha: SHA } }]]);
      expectEscaped(plan(g.path), U);
    });

    it("[RELEASE-009] rejects an answer for the delta tag without an object", () => {
      // Kills reading a 200 without `object` as a missing tag: only a 404 means there is no tag.
      const g = gh([["git/ref/tags/delta", {}]]);
      expectQuotedMessage(
        plan(g.path),
        'delta: the delta tag\'s object must be a commit or a tag, got "undefined"',
      );
      expect(g.calls()).not.toContain("releases/");
    });

    it("[RELEASE-009] fails when a nested tag object is missing", () => {
      // Kills reading a 404 for a tag object the ref names as a missing delta tag.
      const T = "c".repeat(40);
      const dir = tempDir("log-gh-");
      const ref = JSON.stringify({ object: { type: "tag", sha: T } });
      writeFileSync(
        join(dir, "gh"),
        `#!${process.execPath} --no-env-file\nconst a = process.argv.slice(2).join(" ");\nif (a.includes("git/ref/tags/delta")) process.stdout.write(${JSON.stringify(ref)});\nelse { process.stderr.write("gh: Not Found (HTTP 404)\\n"); process.exit(1); }\n`,
      );
      chmodSync(join(dir, "gh"), 0o755);
      const r = plan(dir);
      expect(r.status, r.stderr).toBe(1);
      expect(r.stdout).toBe("");
      expect(r.stderr).toBe(
        `delta: gh api ${escapeForLog(`repos/o/r/git/tags/${T}`)} found no tag object\n`,
      );
    });

    it("[RELEASE-009] rejects a sha that is not a string", () => {
      const g = gh([
        ["git/ref/tags/delta", { object: { type: "commit", sha: 7 } }],
      ]);
      expectQuoted(plan(g.path), "7");
    });

    it("[RELEASE-009] peels a nested annotated tag", () => {
      const g = gh([
        [
          "git/ref/tags/delta",
          { object: { type: "tag", sha: "c".repeat(40) } },
        ],
        [
          "git/tags/" + "c".repeat(40),
          { object: { type: "commit", sha: SHA } },
        ],
        ["releases/tags/delta", { id: 7 }],
        ["releases/7/assets", [[]]],
      ]);
      const r = plan(g.path);
      expect(r.status, r.stderr).toBe(0);
      expect(g.calls()).toContain(`git/tags/${"c".repeat(40)}`);
    });

    it("[RELEASE-009] stops peeling annotated tags at 5 levels", () => {
      const g = gh([
        [
          "git/ref/tags/delta",
          { object: { type: "tag", sha: "c".repeat(40) } },
        ],
        ["git/tags/", { object: { type: "tag", sha: "c".repeat(40) } }],
      ]);
      const r = plan(g.path);
      expectQuotedMessage(r, "delta: ");
      expect(r.stderr).toBe(
        "delta: the delta tag is an annotated tag nested more than 5 levels\n",
      );
      expect(
        g
          .calls()
          .split("\n")
          .filter((l) => l.includes("git/tags/")),
      ).toHaveLength(5);
    });

    /** Routes for the delta tag pointing at `object`, through the nested tag objects of nestedTag. */
    const nested = (levels: number, end: GitObject): [string, unknown][] => {
      const { object, tags } = nestedTag(levels, end);
      return [
        ["git/ref/tags/delta", { object }],
        ...Object.entries(tags).map(([sha, o]): [string, unknown] => [
          "git/tags/" + sha,
          { object: o },
        ]),
      ];
    };
    const tagCalls = (g: { calls: () => string }) =>
      g
        .calls()
        .split("\n")
        .filter((l) => l.includes("git/tags/"));

    it.each([1, 5])(
      "[RELEASE-009] delta.mjs peels an annotated tag nested %i levels, as the workflow does",
      (levels) => {
        const g = gh(nested(levels, { type: "commit", sha: SHA }));
        const r = plan(g.path);
        expect(r.stderr).not.toContain("nested more than");
        expect(tagCalls(g)).toHaveLength(levels);
      },
    );

    it("[RELEASE-009] delta.mjs rejects an annotated tag nested 6 levels, as the workflow does", () => {
      const g = gh(nested(6, { type: "commit", sha: SHA }));
      const r = plan(g.path);
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(
        "delta: the delta tag is an annotated tag nested more than 5 levels\n",
      );
      expect(tagCalls(g)).toHaveLength(5);
    });

    it.each([0, 2])(
      "[RELEASE-009] delta.mjs rejects a blob behind %i tag objects, as the workflow does",
      (levels) => {
        const g = gh(nested(levels, { type: "blob", sha: SHA }));
        const r = plan(g.path);
        expect(r.status).toBe(1);
        expect(r.stderr).toBe(
          `delta: the delta tag's object must be a commit or a tag, got "blob"\n`,
        );
        expect(g.calls()).not.toContain(SHA);
      },
    );

    it("[RELEASE-009] pages.mjs peels an annotated tag, as the workflow does", () => {
      const g = gh(nested(1, { type: "commit", sha: SHA }));
      const r = pages(g.path);
      expect(r.stderr).not.toContain("nested more than");
      expect(tagCalls(g)).toHaveLength(1);
    });

    it("[RELEASE-009] pages.mjs rejects a blob, as the workflow does", () => {
      const g = gh(nested(0, { type: "blob", sha: SHA }));
      const r = pages(g.path);
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(
        `pages: the delta tag's object must be a commit or a tag, got "blob"\n`,
      );
      expect(g.calls()).not.toContain(SHA);
    });

    describe.each(BAD_SHAS)(
      "a tag object sha with %s, which the workflow refuses",
      (_n, bad) => {
        const states: [string, [string, unknown][]][] = [
          [
            "the ref's commit",
            [["git/ref/tags/delta", { object: { type: "commit", sha: bad } }]],
          ],
          [
            "the ref's tag",
            [["git/ref/tags/delta", { object: { type: "tag", sha: bad } }]],
          ],
          ["a peeled commit", nested(1, { type: "commit", sha: bad })],
          ["a peeled tag", nested(1, { type: "tag", sha: bad })],
        ];
        it.each(states)(
          "[RELEASE-009] delta.mjs refuses it in %s before any call uses it",
          (_w, routes) => {
            const g = gh(routes);
            const r = plan(g.path);
            expectQuotedMessage(r, "delta: ");
            expect(r.stderr).toBe(
              `delta: the delta tag's object must have a 40-hex sha, got ${escapeForLog(bad)}\n`,
            );
            expect(g.calls()).not.toContain(bad.trim());
          },
        );
      },
    );

    it("[RELEASE-009] quotes the error of an asset listing that holds null", () => {
      const g = gh([
        ["git/ref/tags/delta", { object: { type: "commit", sha: SHA } }],
        ["releases/tags/delta", { id: 7 }],
        ["releases/7/assets", [[null]]],
      ]);
      expectQuotedMessage(
        plan(g.path),
        'delta: an asset must be an object, got "null"',
      );
    });

    it("[RELEASE-009] deltaCommit rejects a repository that is not owner/name before calling gh", () => {
      const g = gh([["", { object: { type: "commit", sha: SHA } }]]);
      const url = pathToFileURL(join(scripts, "delta.mjs")).href;
      const code =
        "import(process.argv[1]).then((m) => { try { m.deltaCommit(process.argv[2]); } catch (e) { console.error(e.message); } });";
      const r = spawnSync(
        process.execPath,
        ["--no-env-file", "-e", code, url, `o/r${HOSTILE}`],
        {
          cwd: tempDir("log-cwd-"),
          encoding: "utf8",
          env: testEnv({ PATH: g.path }),
        },
      );
      expect(r.stderr).toContain(escapeForLog(`o/r${HOSTILE}`));
      expect(g.calls()).toBe("");
    });
  });

  describe("the delta release and its assets", () => {
    const REF = [
      "git/ref/tags/delta",
      { object: { type: "commit", sha: SHA } },
    ] as [string, unknown];
    // The numbers, null and a path are rows of BAD_IDS, below.
    it(`[RELEASE-009] rejects the release id ${JSON.stringify(U)} before listing its assets`, () => {
      const g = gh([REF, ["releases/tags/delta", { id: U }]]);
      expectEscaped(plan(g.path), U);
      expect(g.calls()).not.toContain("/assets");
    });

    it("[RELEASE-009] rejects the release id true before listing its assets", () => {
      const g = gh([REF, ["releases/tags/delta", { id: true }]]);
      expectQuotedMessage(
        plan(g.path),
        'delta: the delta release id must be a positive integer, got "',
      );
      expect(g.calls()).not.toContain("/assets");
    });

    it(`[RELEASE-009] rejects the version asset id ${JSON.stringify(U)} before downloading it`, () => {
      const g = gh([
        REF,
        ["releases/tags/delta", { id: 7 }],
        ["releases/7/assets", [BUILD(U)]],
      ]);
      expectEscaped(plan(g.path), U);
      expect(g.calls()).not.toContain("releases/assets/");
    });

    it.each<[string, unknown]>([
      ["null", null],
      ["false", false],
      ["0", 0],
      ["an array", [{ id: 7 }]],
    ])(
      "[RELEASE-009] refuses a delta release that is %s, which only a 404 may leave out",
      (_n, body) => {
        // Kills `if (!release) return undefined` and `if (!isObject(release))` dropped: a 200 that isn't an object fails.
        const g = gh([REF, ["releases/tags/delta", body]]);
        const r = plan(g.path);
        expect(r.status, r.stderr).toBe(1);
        expect(r.stderr).toBe(
          `delta: the delta release must be an object, got ${escapeForLog(JSON.stringify(body))}\n`,
        );
        expect(g.calls()).not.toContain("/assets");
      },
    );

    /** `BUILD` as gh would print it, with the raw JSON `text` as the version asset's id. */
    const listing = (text: string): string =>
      JSON.stringify([BUILD(0)]).replace('"id":0', `"id":${text}`);
    // Rows are sent as raw JSON text. "01" is the one row that isn't JSON, so the whole answer is refused.
    it.each(BAD_IDS)(
      "[RELEASE-009] refuses a release id that is %s",
      (_n, bad) => {
        const g = gh([REF, ["releases/tags/delta", { raw: `{"id":${bad}}` }]]);
        expectQuotedMessage(
          plan(g.path),
          bad === "01"
            ? 'delta: gh api "repos/o/r/releases/tags/delta" output is not valid JSON: '
            : "delta: the delta release id must be a positive integer, got ",
        );
        expect(g.calls()).not.toContain("/assets");
      },
    );
    it.each(BAD_IDS)(
      "[RELEASE-009] refuses a version asset id that is %s",
      (_n, bad) => {
        const g = gh([
          REF,
          ["releases/tags/delta", { id: 7 }],
          ["releases/7/assets", { raw: listing(bad) }],
        ]);
        expectQuotedMessage(
          plan(g.path),
          bad === "01"
            ? "delta: the asset listing is not valid JSON: "
            : "delta: the version asset id must be a positive integer, got ",
        );
        expect(g.calls()).not.toContain("releases/assets/");
      },
    );

    it.each(GOOD_IDS)(
      "[RELEASE-009] reads a release id and a version asset id that are %s in decimal, as the workflow does",
      (_n, text, id) => {
        const g = gh([
          REF,
          ["releases/tags/delta", { raw: `{"id":${text}}` }],
          [`releases/${id}/assets`, { raw: listing(text) }],
          [`releases/assets/${id}`, { channel: "delta" }],
        ]);
        const r = plan(g.path);
        expect(r.status, r.stderr).toBe(0);
        expect(g.calls()).toContain(`releases/${id}/assets?`);
        expect(g.calls()).toContain(`releases/assets/${id} `);
      },
    );

    it("[RELEASE-009] downloads the version asset by a valid id", () => {
      const g = gh([
        REF,
        ["releases/tags/delta", { id: 7 }],
        ["releases/7/assets", [BUILD(11)]],
        ["releases/assets/11", { channel: "delta" }],
      ]);
      const r = plan(g.path);
      expect(r.status, r.stderr).toBe(0);
      expect(g.calls()).toContain("releases/assets/11 ");
    });
  });

  describe("release.mjs commits", () => {
    /** A `git` that answers rev-parse HEAD and the tag lookup as given, and nothing else. */
    function git(head: string, tagged: string | undefined): string {
      const dir = tempDir("log-git-");
      const body = `const a = process.argv.slice(2);\nif (a[0] === "rev-parse" && a.includes("HEAD")) process.stdout.write(${JSON.stringify(head)});\nelse if (a[0] === "rev-parse") { ${tagged === undefined ? "process.exit(1)" : `process.stdout.write(${JSON.stringify(tagged)})`}; }\nelse if (a[0] === "show") process.exit(1);`;
      writeFileSync(
        join(dir, "git"),
        `#!${process.execPath} --no-env-file\n${body}\n`,
      );
      chmodSync(join(dir, "git"), 0o755);
      return dir;
    }
    function project(): string {
      const dir = tempDir("log-proj-");
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "x", version: "1.0.0" }),
      );
      writeFileSync(
        join(dir, "CHANGELOG.md"),
        "# Changelog\n\n## 1.0.0\n\n- x\n",
      );
      return dir;
    }
    const plan = (g: string) =>
      runScript(
        "release.mjs",
        ["plan", "--event", "push", "--before", SHA],
        project(),
        { PATH: `${g}${delimiter}${GIT_ENV.PATH}` },
      );

    it("[RELEASE-009] rejects a tagged commit that is not a sha before it can reach the plan's warning", () => {
      const r = plan(git(SHA, RELAYED));
      expectEscaped(r, RELAYED);
      expect(r.stderr).toContain(
        `git rev-parse returned ${escapeForLog(RELAYED)}, not a commit`,
      );
      expect(r.stdout).toBe("");
      expect(r.stderr).not.toContain("::warning::");
    });

    it("[RELEASE-009] rejects a head that is not a sha", () => {
      const r = plan(git(RELAYED, undefined));
      expectEscaped(r, RELAYED);
      expect(r.stderr).toContain(
        `git rev-parse returned ${escapeForLog(RELAYED)}, not a commit`,
      );
      expect(r.stdout).toBe("");
    });

    it("[RELEASE-009] planPush quotes a tagged commit that is not a sha", () => {
      expect(() =>
        planPush({
          version: "1.0.0",
          before: "0.0.0",
          tags: [],
          merged: [],
          changelog: "## 1.0.0\n",
          head: SHA,
          tagged: RELAYED,
        }),
      ).toThrow(
        new Error(`tagged commit ${escapeForLog(RELAYED)} is not a commit`),
      );
    });

    it("[RELEASE-009] planPush quotes a head that is not a sha", () => {
      expect(() =>
        planPush({
          version: "1.0.0",
          before: "0.0.0",
          tags: [],
          merged: [],
          changelog: "## 1.0.0\n",
          head: RELAYED,
          tagged: SHA,
        }),
      ).toThrow(new Error(`head ${escapeForLog(RELAYED)} is not a commit`));
    });
  });

  describe("build-site.mjs version", () => {
    function root(version: unknown): string {
      const dir = tempDir("log-site-");
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "x", version }),
      );
      mkdirSync(join(dir, "gen", "jsonschema"), { recursive: true });
      writeFileSync(join(dir, "gen", "jsonschema", "a.json"), "{}");
      return dir;
    }
    const BAD = `1.0.0${HOSTILE}"<b>`;

    it("[RELEASE-009] rejects a package.json version that is not X.Y.Z before writing the site", () => {
      const out = join(tempDir("log-out-"), "site");
      const r = runScript(
        "build-site.mjs",
        ["--channel", "semver", "--commit", SHA, "--out", out],
        root(BAD),
        { PATH: GIT_ENV.PATH },
      );
      expectEscaped(r, BAD);
      expect(r.stderr).toBe(
        `build-site: version ${escapeForLog(BAD)} is not X.Y.Z without leading zeros\n`,
      );
      expect(existsSync(out)).toBe(false);
    });

    it("[RELEASE-009] rejects a package.json version that is not a string", () => {
      const out = join(tempDir("log-out-"), "site");
      const r = runScript(
        "build-site.mjs",
        ["--channel", "delta", "--commit", SHA, "--out", out],
        root(["1.0.0"]),
        { PATH: GIT_ENV.PATH },
      );
      expectQuotedMessage(r, 'build-site: version "');
      expect(existsSync(out)).toBe(false);
    });
  });

  describe("buf-breaking.mjs", () => {
    function buf(): { path: string; called: string } {
      const dir = tempDir("log-buf-");
      const called = join(dir, "called");
      writeFileSync(
        join(dir, "buf"),
        `#!${process.execPath} --no-env-file\nrequire("node:fs").writeFileSync(${JSON.stringify(called)}, "x");\n`,
      );
      chmodSync(join(dir, "buf"), 0o755);
      return { path: dir, called };
    }
    it.each([
      "main,subdir=x",
      "main#x",
      "a..b",
      "-x",
      "main\nx",
      HOSTILE,
      `x${HOSTILE}`,
    ])("[RELEASE-009] rejects the base %j before calling buf", (base) => {
      const b = buf();
      const r = runScript("buf-breaking.mjs", [], tempDir("log-cwd-"), {
        PATH: `${b.path}${delimiter}${GIT_ENV.PATH}`,
        BUF_BREAKING_AGAINST: base,
      });
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toBe(
        `buf-breaking: BUF_BREAKING_AGAINST must be a git ref, got ${escapeForLog(base)}\n`,
      );
      expect(r.stdout).toBe("");
      for (const line of r.stderr.split("\n"))
        expect(line.startsWith("::"), line).toBe(false);
      expect(existsSync(b.called)).toBe(false);
    });

    it.each(["main", "v1.0.0", "origin/feature-x", "a".repeat(40)])(
      "[RELEASE-009] passes the base %s to buf",
      (base) => {
        const b = buf();
        const r = runScript("buf-breaking.mjs", [], tempDir("log-cwd-"), {
          PATH: `${b.path}${delimiter}${GIT_ENV.PATH}`,
          BUF_BREAKING_AGAINST: base,
        });
        expect(r.status, r.stderr).toBe(0);
        expect(existsSync(b.called)).toBe(true);
      },
    );

    it("[RELEASE-009] quotes the error of a working directory that is gone", () => {
      const dir = tempDir("log-gone-");
      const r = spawnSync(
        "sh",
        ["-c", `cd "$D" && rmdir "$D" && exec "$NODE" --no-env-file "$SCRIPT"`],
        {
          encoding: "utf8",
          env: testEnv({
            D: dir,
            NODE: process.execPath,
            SCRIPT: join(scripts, "buf-breaking.mjs"),
          }),
        },
      );
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toMatch(/^buf-breaking: "ENOENT: process\.cwd failed/);
    });
  });
});
