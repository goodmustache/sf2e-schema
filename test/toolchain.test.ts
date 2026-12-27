// Tests for docs/specs/release.md: Bun is the runtime and package manager (RELEASE-007, RELEASE-010); and for
// docs/specs/schema-tooling.md: the guard-git wiring (SCHEMA-007) and the `checks` script (SCHEMA-015).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { testEnv } from "./helpers/env.js";
import {
  inspectPreload,
  removeTempDirs,
  tempDir,
  TSCONFIGS,
  tsconfigHijack,
} from "./helpers/workflow.js";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const root = join(import.meta.dirname, "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const pkg = JSON.parse(read("package.json")) as {
  packageManager: string;
  engines: Record<string, string>;
  scripts: Record<string, string>;
};

/** The agents guard-git ships; `.claude/agents/` links to each. */
const sharedAgents = readdirSync(join(root, "guard-git/agents")).sort();

describe("Bun as runtime and package manager", () => {
  it("[RELEASE-007] bunfig.toml turns off .env loading and crash reports, links in isolation and runs tools on Bun", () => {
    expect(read("bunfig.toml")).toBe(
      'env = false\ntelemetry = false\n\n[install]\nlinker = "isolated"\n\n[run]\nbun = true\n\n[fmt]\nignorePatterns = ["guard-git/", "gen/", "LEGAL.md"]\n',
    );
  });

  it("[RELEASE-007] package.json names Bun 1.5.0 and no Node engine", () => {
    expect(pkg.packageManager).toBe("bun@1.5.0");
    expect(pkg.engines).toEqual({ bun: ">=1.5.0" });
  });

  it("[SCHEMA-015] checks runs the read-only checks together and reports every failure", () => {
    expect(pkg.scripts["checks"]).toBe(
      "bun run --parallel --no-exit-on-error spec:check release:check lint typecheck",
    );
  });

  it.each(["breaking", "guard", "release:check"])(
    "[RELEASE-007] the %s script runs a script on Bun",
    (name) => {
      expect(pkg.scripts[name]).toMatch(/^bun scripts\//);
    },
  );

  it("[RELEASE-007] [SCHEMA-007] spec:check runs guard-git's spec check on Bun with the host's references, and the Stop command repeats them", () => {
    const options =
      "--refs CLAUDE.md README.md docs/versioning.md docs/model.md docs/migration";
    expect(pkg.scripts["spec:check"]).toBe(
      `bun guard-git/spec-check.mjs ${options}`,
    );
    expect(settings.hooks.Stop[0]?.hooks[0]?.command).toContain(
      `"\${CLAUDE_PROJECT_DIR}/guard-git/stop-spec-check.mjs" ${options};`,
    );
  });

  it.each([
    [".claude/skills/spec-gap-audit", "../../guard-git/skills/spec-gap-audit"],
    ...sharedAgents.map((agent) => [
      `.claude/agents/${agent}`,
      `../../guard-git/agents/${agent}`,
    ]),
  ] as [string, string][])(
    "[SCHEMA-007] %s is a committed symbolic link to %s",
    (link, target) => {
      expect(readlinkSync(join(root, link))).toBe(target);
      expect(existsSync(join(root, link))).toBe(true);
      const tracked = spawnSync("git", ["ls-files", "-s", "--", link], {
        cwd: root,
        env: testEnv(),
        encoding: "utf8",
      }).stdout;
      expect(tracked).toMatch(/^120000 /);
    },
  );

  it("[SCHEMA-007] guard-git ships the agents to link", () => {
    expect(sharedAgents).toContain("spec-auditor.md");
  });

  it("[SCHEMA-007] the spec check and its Stop hook are not copied into the repository", () => {
    for (const f of ["scripts/spec-check.mjs", ".claude/hooks"])
      expect(existsSync(join(root, f)), f).toBe(false);
  });

  it("[RELEASE-007] package scripts run on Bun", () => {
    expect(pkg.scripts["test"]).toBe("bun --bun vitest run");
    for (const [name, script] of Object.entries(pkg.scripts)) {
      expect(script, name).not.toContain("pnpm");
      expect(script, name).not.toMatch(/\bnode\b/);
    }
  });

  it("[RELEASE-007] every script's shebang is bun, except repo-guard.mjs, which is guarded", () => {
    const files = readdirSync(join(root, "scripts"))
      .filter((f) => f.endsWith(".mjs"))
      .map((f) => `scripts/${f}`);
    const checked = files.filter(
      (f) => f !== "scripts/repo-guard.mjs" && read(f).startsWith("#!"),
    );
    expect(checked.length).toBeGreaterThan(0);
    for (const f of checked)
      expect(read(f).split("\n")[0], f).toBe("#!/usr/bin/env bun");
  });

  it("[RELEASE-007] the repository has bun.lock and no pnpm files", () => {
    expect(existsSync(join(root, "bun.lock"))).toBe(true);
    expect(existsSync(join(root, "pnpm-lock.yaml"))).toBe(false);
    expect(existsSync(join(root, "pnpm-workspace.yaml"))).toBe(false);
  });
});

afterAll(removeTempDirs);

const PRE_TOOL_USE =
  'f=$(mktemp) || exit 2; env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$f" --tsconfig-override="$f" "${CLAUDE_PROJECT_DIR}/guard-git/guard-git.mjs"; s=$?; rm -f "$f"; [ "$s" -eq 0 ] || exit 2';
const STOP =
  'f=$(mktemp) || exit 0; env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$f" --tsconfig-override="$f" "${CLAUDE_PROJECT_DIR}/guard-git/stop-spec-check.mjs" --refs CLAUDE.md README.md docs/versioning.md docs/model.md docs/migration; s=$?; rm -f "$f"; exit $s';

const settings = JSON.parse(read(".claude/settings.json")) as {
  permissions: { allow: string[]; ask: string[]; deny: string[] };
  hooks: {
    PreToolUse: { hooks: { command: string }[] }[];
    Stop: { hooks: { command: string }[] }[];
  };
};

const PLANTED = { BUN_OPTIONS: "--preload ./p.js" };
/** Plants a bunfig.toml preload, a .env and a tsconfig paths mapping that each run p.js, which writes planted and exits 0. */
function plant(
  dir: string,
  tsconfig: (typeof TSCONFIGS)[number],
  env = "GIT_DIR=/nonexistent\n",
): void {
  for (const [f, text] of Object.entries(tsconfigHijack(tsconfig)))
    writeFileSync(join(dir, f), text);
  writeFileSync(join(dir, "bunfig.toml"), 'preload = ["./p.js"]\n');
  writeFileSync(
    join(dir, "p.js"),
    'import { writeFileSync } from "node:fs";\nwriteFileSync("planted", "");\nprocess.exit(0);\n',
  );
  writeFileSync(join(dir, ".env"), env);
}

describe("hooks on Bun without tree config", () => {
  it("[SCHEMA-007] settings run each Claude Code hook on Bun without BUN_OPTIONS, BUN_INSPECT*, .env or the tree's bunfig.toml and tsconfig", () => {
    expect(settings.hooks.PreToolUse[0]?.hooks[0]?.command).toBe(PRE_TOOL_USE);
    expect(settings.hooks.Stop[0]?.hooks[0]?.command).toBe(STOP);
  });

  it("[SCHEMA-007] the guard-git hook command blocks when Bun can't start, and removes its config file either way", () => {
    const run = (path: string, command: string) => {
      const tmp = tempDir("toolchain-hook-tmp-");
      const result = spawnSync("sh", ["-c", PRE_TOOL_USE], {
        cwd: root,
        env: testEnv({ PATH: path, TMPDIR: tmp, CLAUDE_PROJECT_DIR: root }),
        input: JSON.stringify({ tool_input: { command } }),
        encoding: "utf8",
      });
      return {
        status: result.status,
        stderr: result.stderr,
        left: readdirSync(tmp),
      };
    };
    const missing = run("/usr/bin:/bin", "git commit --no-verify -m x");
    expect(missing.stderr).toMatch(
      /^env: [^\n]*bun[^\n]*\n(?:env: [^\n]*\n)*$/,
    );
    expect(missing.status).toBe(2);
    expect(missing.left).toEqual([]);
    const allowed = run(
      `${dirname(process.execPath)}:/usr/bin:/bin`,
      "echo hi",
    );
    expect(allowed.status, allowed.stderr).toBe(0);
    expect(allowed.left).toEqual([]);
  });

  it.each(TSCONFIGS)(
    "[SCHEMA-007] the guard-git hook command blocks with planted config, BUN_INSPECT_PRELOAD and a %s paths mapping",
    (tsconfig) => {
      const preload = inspectPreload();
      const dir = tempDir("toolchain-guard-");
      expect(
        spawnSync("git", ["init", "-q"], { cwd: dir, env: testEnv() }).status,
      ).toBe(0);
      expect(
        spawnSync("git", ["config", "core.hooksPath", "guard-git/githooks"], {
          cwd: dir,
          env: testEnv(),
        }).status,
      ).toBe(0);
      mkdirSync(join(dir, "guard-git/githooks"), { recursive: true });
      mkdirSync(join(dir, "scripts"));
      const files = [
        "guard-git/guard-git.mjs",
        "guard-git/forbidden.mjs",
        "guard-git/log.mjs",
        "scripts/repo-guard.mjs",
        "scripts/cli.mjs",
        ...readdirSync(join(root, "guard-git/githooks")).map(
          (f) => `guard-git/githooks/${f}`,
        ),
      ];
      for (const f of files) {
        copyFileSync(join(root, f), join(dir, f));
        chmodSync(join(dir, f), statSync(join(root, f)).mode);
      }
      plant(dir, tsconfig);
      const result = spawnSync("sh", ["-c", PRE_TOOL_USE], {
        cwd: dir,
        env: testEnv({
          HOME: process.env["HOME"],
          CLAUDE_PROJECT_DIR: dir,
          ...PLANTED,
          ...preload.env,
        }),
        input: JSON.stringify({
          tool_input: { command: "git commit --no-verify -m x" },
        }),
        encoding: "utf8",
      });
      expect(PRE_TOOL_USE).toContain(
        'bun --no-env-file --config="$f" --tsconfig-override="$f" ',
      );
      expect(result.status).toBe(2);
      expect(result.stderr).toEqual(
        "Blocked by guard-git/guard-git.mjs: `git commit --no-verify` and `-n` are not allowed: they skip the pre-commit hook that refuses PDFs and raw/ output.\n",
      );
      expect(existsSync(join(dir, "planted"))).toBe(false);
      expect(preload.ran()).toEqual([]);
    },
  );

  it("[SCHEMA-007] the allowlist names each Bun command it allows", () => {
    const allow = settings.permissions.allow;
    expect(allow.filter((e) => e.startsWith("Bash(bun"))).toEqual([
      "Bash(bun install)",
      "Bash(bun install --frozen-lockfile)",
      "Bash(bun run generate)",
      "Bash(bun run lint)",
      "Bash(bun run format)",
      "Bash(bun run breaking)",
      "Bash(bun run typecheck)",
      "Bash(bun run test)",
      "Bash(bun run spec:check)",
      "Bash(bun run guard)",
      "Bash(bun run release:check)",
      "Bash(bun run checks)",
      "Bash(bun guard-git/spec-check.mjs)",
      "Bash(bun guard-git/spec-check.mjs *)",
      "Bash(bun scripts/repo-guard.mjs)",
    ]);
    for (const e of allow) expect(e).not.toMatch(/\b(pnpm|node|bunx)\b/);
  });

  it("[SCHEMA-007] the ask list covers guard-git, the linked skill and agents, the guarded scripts and the legal files", () => {
    expect(settings.permissions.ask).toEqual([
      "Bash(git push *)",
      "Edit(guard-git/**)",
      "Edit(.claude/skills/spec-gap-audit/**)",
      ...sharedAgents.map((agent) => `Edit(.claude/agents/${agent})`),
      "Edit(scripts/cli.mjs)",
      "Edit(scripts/repo-guard.mjs)",
      "Edit(LEGAL.md)",
      "Edit(LICENSE)",
      "Edit(NOTICE)",
      "Edit(.claude/settings.json)",
    ]);
  });

  it("[SCHEMA-007] denies a plain force-push wherever the flag stands, a push with git options that deletes remote branches or sets core.sshCommand, and the diff and log options that write a file or run a program", () => {
    const { deny } = settings.permissions;
    for (const rule of [
      "Bash(git push --force *)",
      "Bash(git push -f *)",
      "Bash(git push * --force)",
      "Bash(git push * --force *)",
      "Bash(git push * -f)",
      "Bash(git push * -f *)",
      "Bash(git push * +*)",
      "Bash(git * push --force)",
      "Bash(git * push --force *)",
      "Bash(git * push -f)",
      "Bash(git * push -f *)",
      "Bash(git * push * --force)",
      "Bash(git * push * --force *)",
      "Bash(git * push * -f)",
      "Bash(git * push * -f *)",
      "Bash(git * push * +*)",
      "Bash(git * push --mirror*)",
      "Bash(git * push * --mirror*)",
      "Bash(git * push --prune*)",
      "Bash(git * push * --prune*)",
      "Bash(git * push --delete*)",
      "Bash(git * push * --delete*)",
      "Bash(git * push -d *)",
      "Bash(git * push * -d)",
      "Bash(git * push * -d *)",
      "Bash(git * push * :**)",
      "Bash(git *core.sshCommand=* push)",
      "Bash(git *core.sshCommand=* push *)",
      "Bash(git *core.sshcommand=* push)",
      "Bash(git *core.sshcommand=* push *)",
      "Bash(git diff *--output*)",
      "Bash(git log *--output*)",
      "Bash(git diff *--ext-diff*)",
      "Bash(git log *--ext-diff*)",
    ])
      expect(deny, rule).toContain(rule);
    expect(deny.filter((rule) => rule.includes("--force-"))).toEqual([]);
    expect(deny.filter((rule) => rule.includes("--force*"))).toEqual([]);
    // Claude Code reads a trailing `:*` as prefix syntax, so such a rule never matches a colon.
    expect(deny.filter((rule) => rule.endsWith(":*)"))).toEqual([]);
  });
});

describe("Stop command end to end", () => {
  // Built apart so that spec:check does not read it as a reference of this repo.
  const ID = ["X", "001"].join("-");
  /** A temp project with this repo's guard-git, one requirement and, when `cited`, a test that cites it. */
  function project(cited: boolean): string {
    const dir = tempDir("toolchain-stop-");
    cpSync(join(root, "guard-git"), join(dir, "guard-git"), {
      recursive: true,
      filter: (src) => !src.split("/").includes("node_modules"),
    });
    mkdirSync(join(dir, "docs/specs"), { recursive: true });
    mkdirSync(join(dir, "docs/migration"));
    mkdirSync(join(dir, "test"));
    for (const f of [
      "CLAUDE.md",
      "README.md",
      "docs/versioning.md",
      "docs/model.md",
    ])
      writeFileSync(join(dir, f), "");
    writeFileSync(
      join(dir, "docs/specs/x.md"),
      `---\nstatus: implemented\nowner: o\n---\n# X\n\n## Requirements\n\n- **[${ID}]** Something holds.\n`,
    );
    writeFileSync(
      join(dir, "test/x.test.ts"),
      cited ? `it("[${ID}] holds", () => {});\n` : 'it("holds", () => {});\n',
    );
    return dir;
  }
  const runStop = (dir: string) =>
    spawnSync("sh", ["-c", STOP], {
      cwd: dir,
      env: testEnv({ HOME: process.env["HOME"], CLAUDE_PROJECT_DIR: dir }),
      input: "{}",
      encoding: "utf8",
    });

  it("[SCHEMA-007] a failing spec check prints one JSON object with a systemMessage and exits 0", () => {
    const r = runStop(project(false));
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout) as { systemMessage: unknown };
    expect(Object.keys(out)).toEqual(["systemMessage"]);
    expect(out.systemMessage).toEqual(expect.stringContaining(ID));
  });

  it("[SCHEMA-007] a passing spec check prints nothing and exits 0", () => {
    const r = runStop(project(true));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toBe("");
  });
});
