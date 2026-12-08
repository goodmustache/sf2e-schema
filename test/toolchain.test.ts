// Tests for docs/specs/release.md: Bun is the runtime and package manager (RELEASE-007, RELEASE-010).
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { testEnv } from "./helpers/env.js";
import { inspectPreload, removeTempDirs, tempDir, TSCONFIGS, tsconfigHijack } from "./helpers/workflow.js";

const root = join(import.meta.dirname, "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const pkg = JSON.parse(read("package.json")) as {
  packageManager: string;
  engines: Record<string, string>;
  scripts: Record<string, string>;
};

describe("Bun as runtime and package manager", () => {
  it("[RELEASE-007] bunfig.toml turns off .env loading and crash reports, links in isolation and runs tools on Bun", () => {
    expect(read("bunfig.toml")).toBe('env = false\ntelemetry = false\n\n[install]\nlinker = "isolated"\n\n[run]\nbun = true\n');
  });

  it("[RELEASE-007] package.json names Bun 1.4.5 and no Node engine", () => {
    expect(pkg.packageManager).toBe("bun@1.4.5");
    expect(pkg.engines).toEqual({ bun: ">=1.4.5" });
  });

  it("[RELEASE-007] package scripts run on Bun", () => {
    for (const name of ["breaking", "spec:check", "guard", "release:check"]) {
      expect(pkg.scripts[name]).toMatch(/^bun scripts\//);
    }
    expect(pkg.scripts["test"]).toBe("bun --bun vitest run");
    for (const [name, script] of Object.entries(pkg.scripts)) {
      expect(script, name).not.toContain("pnpm");
      expect(script, name).not.toMatch(/\bnode\b/);
    }
  });

  it("[RELEASE-007] every script's shebang is bun, except the one that can't be edited", () => {
    const files = ["scripts", ".claude/hooks"].flatMap((dir) =>
      readdirSync(join(root, dir))
        .filter((f) => f.endsWith(".mjs"))
        .map((f) => `${dir}/${f}`),
    );
    const checked = files.filter((f) => f !== "scripts/repo-guard.mjs" && read(f).startsWith("#!"));
    expect(checked.length).toBeGreaterThan(0);
    for (const f of checked) expect(read(f).split("\n")[0], f).toBe("#!/usr/bin/env bun");
  });

  it("[RELEASE-007] the repository has bun.lock and no pnpm files", () => {
    expect(existsSync(join(root, "bun.lock"))).toBe(true);
    expect(existsSync(join(root, "pnpm-lock.yaml"))).toBe(false);
    expect(existsSync(join(root, "pnpm-workspace.yaml"))).toBe(false);
  });
});

afterAll(removeTempDirs);

const PRE_TOOL_USE =
  'f=$(mktemp) || exit 2; env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$f" --tsconfig-override="$f" "${CLAUDE_PROJECT_DIR}/.claude/hooks/guard-git.mjs"; s=$?; rm -f "$f"; [ "$s" -eq 0 ] || exit 2';
const STOP =
  'f=$(mktemp) || exit 0; env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$f" --tsconfig-override="$f" "${CLAUDE_PROJECT_DIR}/.claude/hooks/stop-spec-check.mjs"; s=$?; rm -f "$f"; exit $s';

const settings = JSON.parse(read(".claude/settings.json")) as {
  permissions: { allow: string[] };
  hooks: { PreToolUse: { hooks: { command: string }[] }[]; Stop: { hooks: { command: string }[] }[] };
};

const PLANTED = { BUN_OPTIONS: "--preload ./p.js" };
/** Plants a bunfig.toml preload, a .env and a tsconfig paths mapping that each run p.js, which writes planted and exits 0. */
function plant(dir: string, tsconfig: (typeof TSCONFIGS)[number], env = "GIT_DIR=/nonexistent\n"): void {
  for (const [f, text] of Object.entries(tsconfigHijack(tsconfig))) writeFileSync(join(dir, f), text);
  writeFileSync(join(dir, "bunfig.toml"), 'preload = ["./p.js"]\n');
  writeFileSync(join(dir, "p.js"), 'import { writeFileSync } from "node:fs";\nwriteFileSync("planted", "");\nprocess.exit(0);\n');
  writeFileSync(join(dir, ".env"), env);
}

describe("hooks on Bun without tree config", () => {
  it("[SCHEMA-007] the githooks run repo-guard on Bun without BUN_OPTIONS, BUN_INSPECT*, .env or the tree's bunfig.toml and tsconfig", () => {
    const pre = read(".githooks/pre-commit");
    const ref = read(".githooks/reference-transaction");
    expect(pre.split("\n")).toContain('env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$config" --tsconfig-override="$config" scripts/repo-guard.mjs --staged');
    expect(ref.split("\n").map((l) => l.trim())).toContain(
      'if ! out=$(env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$config" --tsconfig-override="$config" scripts/repo-guard.mjs --commits "$new" --not --branches </dev/null 2>&1); then',
    );
    for (const text of [pre, ref]) {
      expect(text).toContain("config=$(mktemp)");
      expect(text).toContain("trap 'rm -f \"$config\"' EXIT");
      expect(text).not.toMatch(/\bnode\b/);
    }
  });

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
      return { status: result.status, stderr: result.stderr, left: readdirSync(tmp) };
    };
    const missing = run("/usr/bin:/bin", "git commit --no-verify -m x");
    expect(missing.stderr).toContain("bun");
    expect(missing.status).toBe(2);
    expect(missing.left).toEqual([]);
    const allowed = run(`${dirname(process.execPath)}:/usr/bin:/bin`, "echo hi");
    expect(allowed.status, allowed.stderr).toBe(0);
    expect(allowed.left).toEqual([]);
  });

  it.each(TSCONFIGS)("[SCHEMA-007] the guard-git hook command blocks with planted config, BUN_INSPECT_PRELOAD and a %s paths mapping", (tsconfig) => {
    const preload = inspectPreload();
    const dir = tempDir("toolchain-guard-");
    expect(spawnSync("git", ["init", "-q"], { cwd: dir, env: testEnv() }).status).toBe(0);
    expect(spawnSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: dir, env: testEnv() }).status).toBe(0);
    mkdirSync(join(dir, ".claude/hooks"), { recursive: true });
    mkdirSync(join(dir, "scripts"));
    mkdirSync(join(dir, ".githooks"));
    const files = [".claude/hooks/guard-git.mjs", "scripts/repo-guard.mjs", "scripts/cli.mjs", ...readdirSync(join(root, ".githooks")).map((f) => `.githooks/${f}`)];
    for (const f of files) {
      copyFileSync(join(root, f), join(dir, f));
      chmodSync(join(dir, f), statSync(join(root, f)).mode);
    }
    plant(dir, tsconfig);
    const result = spawnSync("sh", ["-c", PRE_TOOL_USE], {
      cwd: dir,
      env: testEnv({ HOME: process.env["HOME"], CLAUDE_PROJECT_DIR: dir, ...PLANTED, ...preload.env }),
      input: JSON.stringify({ tool_input: { command: "git commit --no-verify -m x" } }),
      encoding: "utf8",
    });
    expect(PRE_TOOL_USE).toContain("bun --no-env-file --config=\"$f\" --tsconfig-override=\"$f\" ");
    expect(result.status).toBe(2);
    expect(result.stderr.startsWith("Blocked by .claude/hooks/guard-git.mjs:")).toBe(true);
    expect(existsSync(join(dir, "planted"))).toBe(false);
    expect(preload.ran()).toEqual([]);
  });

  it("[SCHEMA-007] stop-spec-check starts its child without .env or the tree's bunfig.toml and tsconfig", () => {
    const text = read(".claude/hooks/stop-spec-check.mjs");
    const args = text.slice(text.indexOf("spawnSync(process"));
    expect(args).toContain('"--no-env-file"');
    expect(args.indexOf('"--no-env-file"')).toBeLessThan(args.indexOf("`--config=${"));
    expect(args.indexOf("`--config=${")).toBeLessThan(args.indexOf("`--tsconfig-override=${config}`"));
    expect(args.indexOf("`--tsconfig-override=${config}`")).toBeLessThan(args.indexOf(", script,"));
  });

  it("[SCHEMA-007] stop-spec-check passes no BUN_OPTIONS or BUN_INSPECT* to its child", () => {
    // Harmless values reach the hook itself (only a Claude-side command strips them; the inspector listens on a free port), so
    // the child's env shows the hook's own stripping. The preload records each script it runs ahead of and lets it go on, so
    // it must run ahead of the hook only.
    const preload = inspectPreload(false);
    const dir = tempDir("toolchain-stop-env-");
    mkdirSync(join(dir, "scripts"));
    mkdirSync(join(dir, ".claude/hooks"), { recursive: true });
    copyFileSync(join(root, ".claude/hooks/stop-spec-check.mjs"), join(dir, ".claude/hooks/stop-spec-check.mjs"));
    copyFileSync(join(root, "scripts/cli.mjs"), join(dir, "scripts/cli.mjs"));
    writeFileSync(
      join(dir, "scripts/spec-check.mjs"),
      '#!/usr/bin/env bun\nimport { writeFileSync } from "node:fs";\nwriteFileSync("probe.json", JSON.stringify(Object.fromEntries(["BUN_OPTIONS", "BUN_INSPECT", "BUN_INSPECT_PRELOAD", "BUN_INSPECT_CONNECT_TO"].map((k) => [k, process.env[k] ?? null]))));\nprocess.exit(1);\n',
    );
    const result = spawnSync(process.execPath, ["--no-env-file", join(dir, ".claude/hooks/stop-spec-check.mjs")], {
      cwd: dir,
      env: testEnv({ HOME: process.env["HOME"], CLAUDE_PROJECT_DIR: dir, BUN_OPTIONS: "--silent", BUN_INSPECT: "127.0.0.1:0/x", BUN_INSPECT_CONNECT_TO: "x", ...preload.env }),
      input: "{}",
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "probe.json"), "utf8"))).toEqual({ BUN_OPTIONS: null, BUN_INSPECT: null, BUN_INSPECT_PRELOAD: null, BUN_INSPECT_CONNECT_TO: null });
    expect(preload.ran()).toEqual([join(realpathSync(dir), ".claude/hooks/stop-spec-check.mjs")]);
  });

  function stopHookDir(probe: string): string {
    const dir = tempDir("toolchain-stop-allow-");
    mkdirSync(join(dir, "scripts"));
    mkdirSync(join(dir, ".claude/hooks"), { recursive: true });
    copyFileSync(join(root, ".claude/hooks/stop-spec-check.mjs"), join(dir, ".claude/hooks/stop-spec-check.mjs"));
    copyFileSync(join(root, "scripts/cli.mjs"), join(dir, "scripts/cli.mjs"));
    writeFileSync(join(dir, "scripts/spec-check.mjs"), probe);
    return dir;
  }

  function stopHookVars(dir: string, extra: Record<string, string | undefined>) {
    return { HOME: process.env["HOME"], CLAUDE_PROJECT_DIR: dir, DO_NOT_TRACK: undefined, SECRET: "x", ...extra };
  }

  function runStopHook(dir: string, input: string, extra: Record<string, string | undefined> = {}) {
    return spawnSync(process.execPath, ["--no-env-file", join(dir, ".claude/hooks/stop-spec-check.mjs")], {
      cwd: dir,
      env: testEnv(stopHookVars(dir, extra)),
      input,
      encoding: "utf8",
      timeout: 20000,
    });
  }

  const PROBE_KEYS = '#!/usr/bin/env bun\nimport { writeFileSync } from "node:fs";\nwriteFileSync("probe.json", JSON.stringify(Object.keys(process.env)));\nprocess.exit(1);\n';

  it.each([
    ["set", "1", ["DO_NOT_TRACK", "HOME", "PATH"]],
    ["unset", undefined, ["HOME", "PATH"]],
  ])("[SCHEMA-007] stop-spec-check gives its child only PATH, HOME and DO_NOT_TRACK when set (%s)", (_name, value, names) => {
    const dir = stopHookDir(PROBE_KEYS);
    const result = runStopHook(dir, "{}", { DO_NOT_TRACK: value });
    expect(result.status, result.stderr).toBe(0);
    const seen = JSON.parse(readFileSync(join(dir, "probe.json"), "utf8")) as string[];
    const env = testEnv(stopHookVars(dir, { DO_NOT_TRACK: value }));
    expect(seen.filter((n) => n in env).sort()).toEqual(names);
  });

  it.each(['"true"', '"false"', "1", "{}"])("[SCHEMA-007] stop-spec-check checks the specs when stop_hook_active is %s, not exactly true", (value) => {
    const dir = stopHookDir(PROBE_KEYS);
    const r = runStopHook(dir, `{"stop_hook_active":${value}}`);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("systemMessage");
  });

  it("[SCHEMA-007] stop-spec-check stays silent when stop_hook_active is true", () => {
    const dir = stopHookDir(PROBE_KEYS);
    const r = runStopHook(dir, '{"stop_hook_active":true}');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toBe("");
  });

  describe.each(["error", "throw"])("when spawning the child fails by %s", (mode) => {
    function run(): { status: number | null; stderr: string; tmp: string } {
      const dir = tempDir("toolchain-stop-fail-");
      const tmp = tempDir("toolchain-stop-tmp-");
      mkdirSync(join(dir, ".claude/hooks"), { recursive: true });
      mkdirSync(join(dir, "scripts"));
      copyFileSync(join(root, ".claude/hooks/stop-spec-check.mjs"), join(dir, ".claude/hooks/stop-spec-check.mjs"));
      copyFileSync(join(root, "scripts/cli.mjs"), join(dir, "scripts/cli.mjs"));
      writeFileSync(join(dir, "scripts/spec-check.mjs"), "process.exit(0);\n");
      const preload = join(dir, "preload.mjs");
      writeFileSync(
        preload,
        'import { mock } from "bun:test";\nconst real = await import("node:child_process");\nmock.module("node:child_process", () => ({ ...real, spawnSync: () => { if (process.env.SPAWN_MODE === "throw") throw new Error("spawn EMFILE"); return { status: null, stdout: null, stderr: null, error: Object.assign(new Error("spawn EAGAIN"), { code: "EAGAIN", syscall: "spawn" }) }; } }));\n',
      );
      const result = spawnSync(process.execPath, ["--no-env-file", `--preload=${preload}`, join(dir, ".claude/hooks/stop-spec-check.mjs")], {
        cwd: dir,
        env: testEnv({ HOME: process.env["HOME"], CLAUDE_PROJECT_DIR: dir, TMPDIR: tmp, SPAWN_MODE: mode }),
        input: "{}",
        encoding: "utf8",
      });
      return { status: result.status, stderr: result.stderr, tmp };
    }

    it("[SCHEMA-007] stop-spec-check prints the error quoted on one line and exits 1", () => {
      const r = run();
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(mode === "throw" ? "stop-spec-check: spawn EMFILE\n" : 'stop-spec-check: "spawn EAGAIN"\n');
    });

    it("[SCHEMA-007] stop-spec-check removes its temp dir", () => {
      const r = run();
      expect(readdirSync(r.tmp).filter((n) => n.startsWith("stop-spec-check-"))).toEqual([]);
    });
  });

  it("[SCHEMA-007] stop-spec-check removes its temp dir after a failing spec check", () => {
    const dir = tempDir("toolchain-stop-ok-");
    const tmp = tempDir("toolchain-stop-tmp-");
    mkdirSync(join(dir, ".claude/hooks"), { recursive: true });
    mkdirSync(join(dir, "scripts"));
    copyFileSync(join(root, ".claude/hooks/stop-spec-check.mjs"), join(dir, ".claude/hooks/stop-spec-check.mjs"));
    copyFileSync(join(root, "scripts/cli.mjs"), join(dir, "scripts/cli.mjs"));
    writeFileSync(join(dir, "scripts/spec-check.mjs"), "console.log(\"x\");\nprocess.exit(1);\n");
    const result = spawnSync(process.execPath, ["--no-env-file", join(dir, ".claude/hooks/stop-spec-check.mjs")], {
      cwd: dir,
      env: testEnv({ HOME: process.env["HOME"], CLAUDE_PROJECT_DIR: dir, TMPDIR: tmp }),
      input: "{}",
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect((JSON.parse(result.stdout) as { systemMessage: string }).systemMessage.startsWith("spec:check is failing")).toBe(true);
    expect(readdirSync(tmp)).toEqual([]);
  });

  it.each(TSCONFIGS)("[SCHEMA-007] the stop-spec-check hook command and its child ignore planted config, BUN_INSPECT_PRELOAD and a %s paths mapping", (tsconfig) => {
    const preload = inspectPreload();
    const dir = tempDir("toolchain-stop-");
    mkdirSync(join(dir, ".claude/hooks"), { recursive: true });
    mkdirSync(join(dir, "scripts"));
    copyFileSync(join(root, ".claude/hooks/stop-spec-check.mjs"), join(dir, ".claude/hooks/stop-spec-check.mjs"));
    copyFileSync(join(root, "scripts/cli.mjs"), join(dir, "scripts/cli.mjs"));
    writeFileSync(
      join(dir, "scripts/spec-check.mjs"),
      '#!/usr/bin/env bun\nimport { writeFileSync } from "node:fs";\nwriteFileSync("probe.json", JSON.stringify({ planted: process.env.PLANTED ?? null, bunOptions: process.env.BUN_OPTIONS ?? null }));\nconsole.log("x");\nprocess.exit(1);\n',
    );
    plant(dir, tsconfig, "PLANTED=yes\n");
    const result = spawnSync("sh", ["-c", STOP], {
      cwd: dir,
      env: testEnv({ HOME: process.env["HOME"], CLAUDE_PROJECT_DIR: dir, ...PLANTED, ...preload.env }),
      input: "{}",
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect((JSON.parse(result.stdout) as { systemMessage: string }).systemMessage.startsWith("spec:check is failing")).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "probe.json"), "utf8"))).toEqual({ planted: null, bunOptions: null });
    expect(existsSync(join(dir, "planted"))).toBe(false);
    expect(preload.ran()).toEqual([]);
  });

  it("[SCHEMA-007] the allowlist names each Bun command it allows", () => {
    const allow = settings.permissions.allow;
    expect(allow.filter((e) => e.startsWith("Bash(bun"))).toEqual([
      "Bash(bun install)",
      "Bash(bun install --frozen-lockfile)",
      "Bash(bun run generate)",
      "Bash(bun run lint)",
      "Bash(bun run breaking)",
      "Bash(bun run typecheck)",
      "Bash(bun run test)",
      "Bash(bun run spec:check)",
      "Bash(bun run guard)",
      "Bash(bun run release:check)",
      "Bash(bun scripts/spec-check.mjs)",
      "Bash(bun scripts/spec-check.mjs *)",
      "Bash(bun scripts/repo-guard.mjs)",
    ]);
    for (const e of allow) expect(e).not.toMatch(/\b(pnpm|node|bunx)\b/);
  });
});
