import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testEnv } from "./helpers/env.js";
import {
  inspectPreload,
  removeTempDirs,
  root as REPO,
  tempDir,
} from "./helpers/workflow.js";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

afterAll(removeTempDirs);

/** A bash 5 or later, where one is installed: the `bash` on PATH or Homebrew's. macOS's /bin/bash is 3.2. */
const BASH5 = ["bash", "/opt/homebrew/bin/bash", "/usr/local/bin/bash"].find(
  (b) => {
    const out = spawnSync(b, ["-c", "echo $BASH_VERSINFO"], {
      encoding: "utf8",
      env: testEnv(),
    });
    return out.status === 0 && Number(out.stdout.trim()) >= 5;
  },
);
const SHELLS: [string, string | undefined][] = [
  ["/bin/bash", "/bin/bash"],
  ["bash 5", BASH5],
];

/** One test per shell, `%s` in the title naming it; the bash 5 leg shows as skipped where no bash 5 is installed. */
function eachShell(title: string, fn: (shell: string) => void) {
  for (const [name, shell] of SHELLS)
    it.skipIf(shell === undefined)(title.replace("%s", name), () => fn(shell!));
}

/**
 * A stub `claude` that prints `list.json` for `plugin list --json` and exits with `list-rc`,
 * and logs each `plugin install` and exits with `install-rc`.
 */
const CLAUDE_STUB = `#!/usr/bin/env bash
d=$(dirname "$0")
if [ "$1 $2 $3" = "plugin list --json" ]; then cat "$d/list.json"; exit "$(cat "$d/list-rc")"; fi
if [ "$1 $2" = "plugin install" ]; then shift 2; echo "$*" >> "$d/installs.log"; exit "$(cat "$d/install-rc")"; fi
exit 2
`;

/** The `git` and `bash` that `which` finds, linked into `bin` so that `PATH` needs no directory that also holds a real `node` or `typescript-language-server`. */
function linkTool(bin: string, name: string) {
  const found = execFileSync("which", [name], {
    encoding: "utf8",
    env: testEnv(),
  }).trim();
  symlinkSync(found, join(bin, name));
}

/** `text` as one literal argument to sh. */
function sq(text: string) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** A stub `bun` that logs `add -g` and `pm bin -g`, and hands everything else to the real Bun. */
function bunStub(
  bin: string,
  globalDir: string,
  globalBin: string | undefined,
) {
  const cliPath = join(
    globalDir,
    "node_modules/typescript-language-server/lib/cli.mjs",
  );
  const stub = `#!/bin/sh
if [ "$1 $2" = "add -g" ]; then
  echo "$*" >> ${sq(join(bin, "bun.log"))}
  mkdir -p ${sq(dirname(cliPath))}
  printf 'stub cli\\n' > ${sq(cliPath)}
  ${globalBin === undefined ? `ln -sf ${sq(cliPath)} ${sq(join(bin, "typescript-language-server"))}` : ":"}
  exit 0
fi
if [ "$1 $2 $3" = "pm bin -g" ]; then echo "${globalBin ?? bin}"; exit 0; fi
exec "${process.execPath}" --no-env-file "$@"
`;
  writeFileSync(join(bin, "bun"), stub);
  chmodSync(join(bin, "bun"), 0o755);
}

/** Runs a copy of setup-claude.sh in a new git repository; `installed` is what `claude plugin list --json` prints (a string as is); `withClaude: false` leaves `claude` off PATH. */
function setup(
  installed: unknown,
  installRc = 0,
  listRc = 0,
  withServer = true,
  globalBin?: string,
  globalSub = "",
  shell = "/bin/bash",
  wrapper?: string,
  withEntry = true,
  withClaude = true,
) {
  const repo = tempDir("setup-claude-");
  mkdirSync(join(repo, "scripts"));
  copyFileSync(
    join(REPO, "scripts/setup-claude.sh"),
    join(repo, "scripts/setup-claude.sh"),
  );
  execFileSync("git", ["init", "-q"], { cwd: repo, env: testEnv() });
  const bin = tempDir("setup-claude-bin-");
  if (withClaude) {
    writeFileSync(join(bin, "claude"), CLAUDE_STUB);
    chmodSync(join(bin, "claude"), 0o755);
  }
  if (withServer) {
    writeFileSync(join(bin, "typescript-language-server"), "#!/bin/sh\n");
    chmodSync(join(bin, "typescript-language-server"), 0o755);
  }
  const globalDir = join(tempDir("setup-claude-global-"), globalSub);
  if (wrapper !== undefined) {
    const cli = join(
      globalDir,
      "node_modules/typescript-language-server/lib/cli.mjs",
    );
    if (withEntry) {
      mkdirSync(
        join(globalDir, "node_modules/typescript-language-server/lib"),
        { recursive: true },
      );
      writeFileSync(cli, "stub cli\n");
    }
    const server = join(bin, "typescript-language-server");
    if (wrapper === "@LINK@") {
      rmSync(server);
      symlinkSync(cli, server);
    } else {
      writeFileSync(
        server,
        wrapper
          .replaceAll("@GLOBAL@", globalDir)
          .replaceAll("@ENTRY@", withEntry ? realpathSync(cli) : cli),
      );
    }
  }
  linkTool(bin, "git");
  linkTool(bin, "bash");
  bunStub(bin, globalDir, globalBin);
  writeFileSync(
    join(bin, "node"),
    "#!/bin/sh\necho node must not run >&2\nexit 97\n",
  );
  chmodSync(join(bin, "node"), 0o755);
  writeFileSync(
    join(bin, "list.json"),
    typeof installed === "string" ? installed : JSON.stringify(installed),
  );
  writeFileSync(join(bin, "list-rc"), String(listRc));
  writeFileSync(join(bin, "install-rc"), String(installRc));
  writeFileSync(join(bin, "installs.log"), "");
  /** Runs the script again in the same repository, with the same stubs and environment. */
  const run = () =>
    spawnSync(shell, [join(repo, "scripts/setup-claude.sh")], {
      cwd: repo,
      encoding: "utf8",
      env: testEnv({
        PATH: `${bin}:/usr/bin:/bin`,
        BUN_INSTALL_GLOBAL_DIR: globalDir,
      }),
    });
  const res = run();
  const installs = readFileSync(join(bin, "installs.log"), "utf8")
    .split("\n")
    .filter(Boolean);
  const hooksPath = spawnSync("git", ["config", "--get", "core.hooksPath"], {
    cwd: repo,
    encoding: "utf8",
    env: testEnv(),
  }).stdout;
  return { res, installs, hooksPath, bin, globalDir, run };
}

describe("setup-claude.sh", () => {
  it("[SCHEMA-007] leaves an existing wrapper alone when Bun's global bin is not on PATH", () => {
    const globalBin = tempDir("setup-claude-globalbin-");
    const wrapper = join(globalBin, "typescript-language-server");
    const text = `#!/bin/sh\nexec bun "/somewhere/cli.mjs" "$@"\n`;
    writeFileSync(wrapper, text);
    chmodSync(wrapper, 0o755);
    const { res } = setup([], 0, 0, false, globalBin);
    expect(res.status, res.stderr).toBe(0);
    expect(readFileSync(wrapper, "utf8")).toBe(text);
  });

  const OURS = `#!/bin/sh\nexec env -u BUN_OPTIONS -u BUN_INSPECT bun '@GLOBAL@/node_modules/typescript-language-server/lib/cli.mjs' "$@"\n`;

  it("[SCHEMA-007] rewrites an outdated wrapper of its own even when typescript-language-server is on PATH", () => {
    const { res, bin, globalDir } = setup(
      [],
      0,
      0,
      true,
      undefined,
      "",
      "/bin/bash",
      OURS,
    );
    expect(res.status, res.stderr).toBe(0);
    const cli = realpathSync(
      join(globalDir, "node_modules/typescript-language-server/lib/cli.mjs"),
    );
    const wrapper = join(bin, "typescript-language-server");
    expect(readFileSync(wrapper, "utf8")).toBe(
      `#!/bin/sh\nexec env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config=/dev/null --tsconfig-override=/dev/null ${sq(cli)} "$@"\n`,
    );
    expect(lstatSync(wrapper).mode & 0o777).toBe(0o755);
    expect(existsSync(join(bin, "bun.log"))).toBe(false);
  });

  it("[SCHEMA-007] keeps a wrapper of its own whose global entry is not found, and warns on stderr naming it", () => {
    const { res, bin, globalDir } = setup(
      [],
      0,
      0,
      true,
      undefined,
      "",
      "/bin/bash",
      OURS,
      false,
    );
    const wrapper = join(bin, "typescript-language-server");
    expect(res.status, res.stderr).toBe(0);
    expect(readFileSync(wrapper, "utf8")).toBe(
      OURS.replaceAll("@GLOBAL@", globalDir),
    );
    expect(res.stderr).toBe(
      `setup-claude: kept ${wrapper}: its global entry was not found\n`,
    );
  });

  it("[SCHEMA-007] leaves a wrapper that is already current untouched", () => {
    const current = `#!/bin/sh\nexec env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config=/dev/null --tsconfig-override=/dev/null '@ENTRY@' "$@"\n`;
    const { res, bin, run } = setup(
      [],
      0,
      0,
      true,
      undefined,
      "",
      "/bin/bash",
      current,
    );
    expect(res.status, res.stderr).toBe(0);
    const wrapper = join(bin, "typescript-language-server");
    const ino = statSync(wrapper).ino;
    const text = readFileSync(wrapper, "utf8");
    const again = run();
    expect(again.status, again.stderr).toBe(0);
    expect(again.stderr).toBe("");
    expect(statSync(wrapper).ino).toBe(ino);
    expect(readFileSync(wrapper, "utf8")).toBe(text);
  });

  it("[SCHEMA-007] replaces the link to the server on PATH with a wrapper that runs it on Bun", () => {
    const { res, bin, globalDir } = setup(
      [],
      0,
      0,
      true,
      undefined,
      "",
      "/bin/bash",
      "@LINK@",
    );
    expect(res.status, res.stderr).toBe(0);
    const wrapper = join(bin, "typescript-language-server");
    expect(lstatSync(wrapper).isSymbolicLink()).toBe(false);
    const cli = realpathSync(
      join(globalDir, "node_modules/typescript-language-server/lib/cli.mjs"),
    );
    expect(readFileSync(wrapper, "utf8")).toBe(
      `#!/bin/sh\nexec env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config=/dev/null --tsconfig-override=/dev/null ${sq(cli)} "$@"\n`,
    );
    expect(existsSync(join(bin, "bun.log"))).toBe(false);
  });

  it("[SCHEMA-007] leaves a file that is neither a link nor its wrapper alone when typescript-language-server is on PATH", () => {
    const { res, bin } = setup([], 0, 0, true);
    expect(res.status, res.stderr).toBe(0);
    expect(readFileSync(join(bin, "typescript-language-server"), "utf8")).toBe(
      "#!/bin/sh\n",
    );
    expect(existsSync(join(bin, "bun.log"))).toBe(false);
  });

  it("[SCHEMA-007] writes the sed expression of the spec to quote the entry", () => {
    const script = readFileSync(join(REPO, "scripts/setup-claude.sh"), "utf8");
    expect(script).toContain(String.raw`sed "s/'/'\\\\''/g"`);
    expect(script).not.toContain("${entry//");
  });

  it("[SCHEMA-007] installs typescript-language-server with Bun and runs it on Bun", () => {
    const { res, bin, globalDir } = setup([], 0, 0, false);
    expect(res.status, res.stderr).toBe(0);
    expect(readFileSync(join(bin, "bun.log"), "utf8")).toBe(
      "add -g typescript-language-server typescript@6\n",
    );
    const cli = join(
      globalDir,
      "node_modules/typescript-language-server/lib/cli.mjs",
    );
    expect(readFileSync(cli, "utf8")).toBe("stub cli\n");
    const wrapper = join(bin, "typescript-language-server");
    const stat = lstatSync(wrapper);
    expect(stat.isSymbolicLink()).toBe(false);
    expect(stat.isFile()).toBe(true);
    expect(stat.mode & 0o777).toBe(0o755);
    expect(readFileSync(wrapper, "utf8")).toBe(
      `#!/bin/sh\nexec env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config=/dev/null --tsconfig-override=/dev/null ${sq(realpathSync(cli))} "$@"\n`,
    );
  });

  it.each([
    ["a space, a $ and a backtick", "a b$USER`touch pwned` $(touch pwned2)"],
    ["single and double quotes", `it's "q" x`],
  ])(
    "[SCHEMA-007] the typescript-language-server wrapper runs an entry whose path has %s as one literal argument",
    (_case, sub) => {
      const { res, bin, globalDir } = setup([], 0, 0, false, undefined, sub);
      expect(res.status, res.stderr).toBe(0);
      writeFileSync(
        join(globalDir, "node_modules/typescript-language-server/lib/cli.mjs"),
        'console.log("server");\n',
      );
      const project = tempDir("setup-claude-project-");
      const bunBin = tempDir("setup-claude-realbun-");
      symlinkSync(process.execPath, join(bunBin, "bun"));
      const run = spawnSync(
        join(bin, "typescript-language-server"),
        ["--stdio"],
        {
          cwd: project,
          encoding: "utf8",
          env: testEnv({ PATH: `${bunBin}:/usr/bin:/bin`, USER: "someone" }),
        },
      );
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout).toBe("server\n");
      expect(existsSync(join(project, "pwned"))).toBe(false);
      expect(existsSync(join(project, "pwned2"))).toBe(false);
    },
  );

  eachShell(
    "[SCHEMA-007] under %s, refuses to wrap an entry whose path has a newline, and leaves the link alone",
    (shell) => {
      const { res, bin } = setup([], 0, 0, false, undefined, "a\nb", shell);
      expect(res.status).not.toBe(0);
      expect(res.stderr).toMatch(
        /^Refusing to wrap an entry path that contains a newline: [^\n]*a\?b\/node_modules\/typescript-language-server\/lib\/cli\.mjs\n$/,
      );
      expect(
        lstatSync(join(bin, "typescript-language-server")).isSymbolicLink(),
      ).toBe(true);
    },
  );

  describe("the wrapper of one plain install", () => {
    /** What the tests here only read: the installed wrapper, its entry, which prints what was planted, and a directory holding the real Bun. */
    const shared: {
      wrapper: string;
      cli: string;
      bunBin: string;
      /** Set once the setup has finished. */
      state?: string[];
    } = { wrapper: "", cli: "", bunBin: "" };
    const sharedState = (): string[] =>
      [shared.wrapper, shared.cli].map((path) => readFileSync(path, "utf8"));
    beforeAll(() => {
      const { res, bin, globalDir } = setup([], 0, 0, false);
      expect(res.status, res.stderr).toBe(0);
      shared.wrapper = join(bin, "typescript-language-server");
      shared.cli = join(
        globalDir,
        "node_modules/typescript-language-server/lib/cli.mjs",
      );
      writeFileSync(
        shared.cli,
        'console.log(`server ${process.env.PLANTED ?? "-"}`);\n',
      );
      shared.bunBin = tempDir("setup-claude-realbun-");
      symlinkSync(process.execPath, join(shared.bunBin, "bun"));
      shared.state = sharedState();
    }, 30_000);
    afterAll(() => {
      if (shared.state)
        expect(sharedState(), "a test wrote to the shared install").toEqual(
          shared.state,
        );
    });

    it.each([
      [
        "a bunfig.toml preload",
        { "bunfig.toml": 'preload = ["./pre.js"]\n' },
        {},
      ],
      ["a .env file", { ".env": "PLANTED=env\n" }, {}],
      [
        "a tsconfig.json whose paths replace the entry",
        { "tsconfig.json": '{"compilerOptions":{"paths":{"*":["./p.js"]}}}\n' },
        {},
      ],
      [
        "a jsconfig.json whose paths replace the entry",
        { "jsconfig.json": '{"compilerOptions":{"paths":{"*":["./p.js"]}}}\n' },
        {},
      ],
      ["BUN_OPTIONS with a preload", {}, { BUN_OPTIONS: "--preload ./pre.js" }],
      ["BUN_INSPECT_PRELOAD", {}, "inspect"],
    ] as const)(
      "[SCHEMA-007] the typescript-language-server wrapper ignores %s in the project it runs in",
      (_case, files, extra) => {
        const project = tempDir("setup-claude-project-");
        writeFileSync(join(project, "pre.js"), 'console.log("preload");\n');
        writeFileSync(join(project, "p.js"), 'console.log("hijack");\n');
        for (const [name, text] of Object.entries(files))
          writeFileSync(join(project, name), text);
        const inspect = inspectPreload();
        const vars = extra === "inspect" ? inspect.env : extra;
        const run = spawnSync(shared.wrapper, ["--stdio"], {
          cwd: project,
          encoding: "utf8",
          env: testEnv({ PATH: `${shared.bunBin}:/usr/bin:/bin`, ...vars }),
        });
        expect(run.status, run.stderr).toBe(0);
        expect(run.stdout).toBe("server -\n");
        expect(inspect.ran()).toEqual([]);
      },
    );
  });

  it("[SCHEMA-007] warns, naming the directory, when Bun's global bin is not on PATH, and still succeeds", () => {
    const globalBin = tempDir("setup-claude-globalbin-");
    const { res } = setup([], 0, 0, false, globalBin);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stderr).toBe(
      `Warning: ${globalBin} is not on your PATH, so Claude Code can't find typescript-language-server there. Add it to PATH (for example in your shell profile) and restart Claude Code.\n`,
    );
  });

  it("[SCHEMA-007] does not warn when Bun's global bin is on PATH", () => {
    const { res } = setup([], 0, 0, false);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stderr).not.toContain("Warning");
  });

  it("[SCHEMA-007] skips a plugin installed for the user from another marketplace and installs the rest", () => {
    const { res, installs, hooksPath } = setup([
      { id: "superpowers@anthropic-plugin-directory", scope: "user" },
    ]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toBe(
      "superpowers is already installed for your user (superpowers@anthropic-plugin-directory); skipping.\nDone. Start Claude Code in this folder, accept the workspace trust prompt,\nthen run /plugin to confirm Superpowers and typescript-lsp are active.\n",
    );
    expect(installs).toEqual([
      "typescript-lsp@claude-plugins-official --scope project",
    ]);
    expect(hooksPath).toBe("guard-git/githooks\n");
  });

  it("[SCHEMA-007] installs both plugins when neither is installed for the user", () => {
    const { res, installs, hooksPath } = setup([
      { id: "superpowers@claude-plugins-official", scope: "project" },
      { id: "superpowers-extra@claude-plugins-official", scope: "user" },
    ]);
    expect(res.status, res.stderr).toBe(0);
    expect(installs).toEqual([
      "superpowers@claude-plugins-official --scope project",
      "typescript-lsp@claude-plugins-official --scope project",
    ]);
    expect(hooksPath).toBe("guard-git/githooks\n");
  });

  it.each([
    ["fails", "", 1],
    ["prints text that isn't JSON", "Installed plugins:", 0],
    ["prints JSON that isn't a list", "{}", 0],
  ])(
    "[SCHEMA-007] installs both plugins when the plugin list %s",
    (_case, output, listRc) => {
      const { res, installs } = setup(output, 0, listRc);
      expect(res.status, res.stderr).toBe(0);
      expect(installs).toEqual([
        "superpowers@claude-plugins-official --scope project",
        "typescript-lsp@claude-plugins-official --scope project",
      ]);
    },
  );

  it("[SCHEMA-007] reads the plugin list's output whatever its exit status", () => {
    const { res, installs } = setup(
      [{ id: "superpowers@anthropic-plugin-directory", scope: "user" }],
      0,
      1,
    );
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain(
      "superpowers is already installed for your user (superpowers@anthropic-plugin-directory); skipping.",
    );
    expect(installs).toEqual([
      "typescript-lsp@claude-plugins-official --scope project",
    ]);
  });

  it("[SCHEMA-007] stops when an install fails, after setting core.hooksPath", () => {
    const { res, installs, hooksPath } = setup([], 1);
    expect(res.status).not.toBe(0);
    expect(installs).toEqual([
      "superpowers@claude-plugins-official --scope project",
    ]);
    expect(hooksPath).toBe("guard-git/githooks\n");
  });

  it("[SCHEMA-007] exits 1 when the claude CLI is missing, after setting core.hooksPath and before installing anything", () => {
    const { res, installs, hooksPath, bin } = setup(
      [],
      0,
      0,
      false,
      undefined,
      "",
      "/bin/bash",
      undefined,
      true,
      false,
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toBe(
      "Claude Code CLI not found. Install it first: https://code.claude.com\n",
    );
    expect(hooksPath).toBe("guard-git/githooks\n");
    expect(existsSync(join(bin, "bun.log"))).toBe(false);
    expect(installs).toEqual([]);
  });
});
