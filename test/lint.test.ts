// Tests for docs/specs/schema-tooling.md: Oxlint with type-aware rules (SCHEMA-008).
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { testEnv } from "./helpers/env.js";
import {
  forbiddenDependencies,
  formatterConfigFiles,
  formatterSettings,
} from "./helpers/manifest.js";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const root = join(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies: Record<string, string>;
};
const rawConfig = readFileSync(join(root, ".oxlintrc.json"), "utf8");
const rawLines = rawConfig.split("\n");
const wholeLineComment = /^\s*\/\//;

interface Override {
  files: string[];
  rules: Record<string, unknown>;
}
interface Config {
  categories: Record<string, string>;
  plugins: string[];
  rules: Record<string, unknown>;
  ignorePatterns: string[];
  jsPlugins?: unknown[];
  overrides: Override[];
}
const config = JSON.parse(
  rawLines.filter((line) => !wholeLineComment.test(line)).join("\n"),
) as Config;

const base = JSON.parse(
  readFileSync(join(root, "test", "fixtures", "oxlint-base.json"), "utf8"),
) as Config;

const TYPE_AWARE = [
  "no-floating-promises",
  "await-thenable",
  "no-misused-spread",
  "no-base-to-string",
  "no-for-in-array",
  "no-array-delete",
  "unbound-method",
  "restrict-template-expressions",
  "require-array-sort-compare",
  "no-unnecessary-type-assertion",
  "no-redundant-type-constituents",
  "no-implied-eval",
  "no-duplicate-type-constituents",
];

/** The base rules typescript-eslint's `eslint-recommended` leaves to the TypeScript compiler. */
const TS_CHECKED = [
  "constructor-super",
  "getter-return",
  "no-class-assign",
  "no-const-assign",
  "no-dupe-class-members",
  "no-dupe-keys",
  "no-func-assign",
  "no-import-assign",
  "no-new-native-nonconstructor",
  "no-obj-calls",
  "no-redeclare",
  "no-setter-return",
  "no-this-before-super",
  "no-unreachable",
  "no-unsafe-negation",
  "no-with",
];

/** Every top-level rule `.oxlintrc.json` enables, with its level, sorted by name. */
const TOP_RULES: [string, unknown][] = [
  ["constructor-super", "error"],
  ["for-direction", "error"],
  ["getter-return", "error"],
  ["guard-git/scanner-agrees", "error"],
  ["no-array-constructor", "error"],
  ["no-async-promise-executor", "error"],
  ["no-case-declarations", "error"],
  ["no-class-assign", "error"],
  ["no-compare-neg-zero", "error"],
  ["no-cond-assign", "error"],
  ["no-const-assign", "error"],
  ["no-constant-binary-expression", "error"],
  ["no-constant-condition", "error"],
  ["no-control-regex", "error"],
  ["no-debugger", "error"],
  ["no-delete-var", "error"],
  ["no-dupe-class-members", "error"],
  ["no-dupe-else-if", "error"],
  ["no-dupe-keys", "error"],
  ["no-duplicate-case", "error"],
  ["no-empty", "error"],
  ["no-empty-character-class", "error"],
  ["no-empty-pattern", "error"],
  ["no-empty-static-block", "error"],
  ["no-ex-assign", "error"],
  ["no-extra-boolean-cast", "error"],
  ["no-fallthrough", "error"],
  ["no-func-assign", "error"],
  ["no-global-assign", "error"],
  ["no-import-assign", "error"],
  ["no-invalid-regexp", "error"],
  [
    "no-irregular-whitespace",
    ["error", { skipJSXText: false, skipRegExps: false, skipTemplates: false }],
  ],
  ["no-loss-of-precision", "error"],
  ["no-misleading-character-class", "error"],
  ["no-new-native-nonconstructor", "error"],
  ["no-nonoctal-decimal-escape", "error"],
  ["no-obj-calls", "error"],
  ["no-prototype-builtins", "error"],
  ["no-redeclare", "error"],
  ["no-regex-spaces", "error"],
  ["no-self-assign", "error"],
  ["no-setter-return", "error"],
  ["no-shadow-restricted-names", "error"],
  ["no-sparse-arrays", "error"],
  ["no-this-before-super", "error"],
  ["no-unassigned-vars", "error"],
  ["no-unexpected-multiline", "error"],
  ["no-unreachable", "error"],
  ["no-unsafe-finally", "error"],
  ["no-unsafe-negation", "error"],
  ["no-unsafe-optional-chaining", "error"],
  ["no-unused-expressions", "error"],
  ["no-unused-labels", "error"],
  ["no-unused-private-class-members", "error"],
  [
    "no-unused-vars",
    [
      "error",
      {
        varsIgnorePattern: "^$",
        argsIgnorePattern: "^$",
        caughtErrorsIgnorePattern: "^$",
        destructuredArrayIgnorePattern: "^$",
        reportVarsOnlyUsedAsTypes: true,
      },
    ],
  ],
  ["no-useless-backreference", "error"],
  ["no-useless-catch", "error"],
  ["no-useless-escape", "error"],
  ["no-with", "error"],
  ["preserve-caught-error", "error"],
  ["require-yield", "error"],
  ["typescript/await-thenable", "error"],
  ["typescript/ban-ts-comment", "error"],
  ["typescript/no-array-delete", "error"],
  ["typescript/no-base-to-string", "error"],
  ["typescript/no-duplicate-enum-values", "error"],
  ["typescript/no-duplicate-type-constituents", "error"],
  ["typescript/no-empty-object-type", "error"],
  ["typescript/no-explicit-any", "error"],
  ["typescript/no-extra-non-null-assertion", "error"],
  ["typescript/no-floating-promises", "error"],
  ["typescript/no-for-in-array", "error"],
  ["typescript/no-implied-eval", "error"],
  ["typescript/no-misused-new", "error"],
  ["typescript/no-misused-spread", "error"],
  ["typescript/no-namespace", "error"],
  ["typescript/no-non-null-asserted-optional-chain", "error"],
  ["typescript/no-redundant-type-constituents", "error"],
  ["typescript/no-require-imports", "error"],
  ["typescript/no-this-alias", "error"],
  ["typescript/no-unnecessary-type-assertion", "error"],
  ["typescript/no-unnecessary-type-constraint", "error"],
  ["typescript/no-unsafe-declaration-merging", "error"],
  ["typescript/no-unsafe-function-type", "error"],
  ["typescript/no-wrapper-object-types", "error"],
  ["typescript/prefer-as-const", "error"],
  ["typescript/prefer-namespace-keyword", "error"],
  ["typescript/require-array-sort-compare", "error"],
  ["typescript/restrict-template-expressions", "error"],
  ["typescript/triple-slash-reference", "error"],
  ["typescript/unbound-method", "error"],
  ["use-isnan", "error"],
  ["valid-typeof", "error"],
];

const PROTECTED = ["scripts/cli.mjs", "scripts/repo-guard.mjs"];

const tsOverride = (c: Config) =>
  c.overrides.find((o) => o.files.includes("**/*.ts"));
const levelOf = (setting: unknown) =>
  Array.isArray(setting) ? setting[0] : setting;
/** The levels at which Oxlint fails the run. Everything else (`0`, `1`, `"off"`, `"allow"`, `"warn"`) lets a violation through. */
const ENFORCING = [2, "error", "deny"];
const offRules = (rules: Record<string, unknown>): string[] =>
  Object.entries(rules)
    .filter(
      ([, setting]) => !ENFORCING.includes(levelOf(setting) as string | number),
    )
    .map(([name]) => name);
const optionRules = (rules: Record<string, unknown>): string[] =>
  Object.entries(rules)
    .filter(([, setting]) => Array.isArray(setting) && setting.length > 1)
    .map(([name]) => name);

/** Rules configured with options. Each needs a behavioural test below. */
const WITH_OPTIONS = ["no-irregular-whitespace", "no-unused-vars"];

/** Oxlint through `bun run`, so the `tsrs-lint` launcher (`#!/usr/bin/env node`) gets Bun's node link. */
function oxlint(cwd: string, args: string[]) {
  return spawnSync(
    process.execPath,
    ["--no-env-file", "run", "--bun", "oxlint", ...args],
    {
      cwd,
      encoding: "utf8",
      env: testEnv({ HOME: process.env["HOME"] }),
    },
  );
}

/** A temp directory holding the repository's `.oxlintrc.json`, its `node_modules`, the `guard-git/` that the config loads a plugin from, and a strict `tsconfig.json`. */
function oxlintDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "oxlint-"));
  dirs.push(dir);
  copyFileSync(join(root, ".oxlintrc.json"), join(dir, ".oxlintrc.json"));
  writeFileSync(
    join(dir, "tsconfig.json"),
    '{"compilerOptions":{"strict":true,"module":"nodenext","target":"es2023","noEmit":true,"jsx":"preserve"},"include":["**/*.ts","**/*.tsx"]}',
  );
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  symlinkSync(join(root, "guard-git"), join(dir, "guard-git"));
  return dir;
}
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** Whether `version` is one version, not a range, and `locked`, the lockfile's resolution, is that version of `name`. */
function isExactlyLocked(name: string, version: string, locked: string) {
  return (
    /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version) &&
    locked === `${name}@${version}`
  );
}

describe("Oxlint", () => {
  it("[SCHEMA-008] lint runs type-aware Oxlint, buf lint, buf format and bun fmt --check; format fixes with bun fmt, and no fmt script shadows bun fmt", () => {
    expect(pkg.scripts["lint"]).toBe(
      "bun run --parallel --no-exit-on-error 'oxlint --type-aware --disable-nested-config' 'buf lint' 'buf format --diff --exit-code' 'bun fmt --check'",
    );
    expect(pkg.scripts["format"]).toBe(
      "bun fmt && oxlint --type-aware --disable-nested-config --fix && bun fmt",
    );
    expect(pkg.scripts["fmt"]).toBeUndefined();
  });

  it("[SCHEMA-008] bunfig.toml's [fmt] ignores only the subtree, generated code and LEGAL.md, and no oxfmt config or formatter dependency changes bun fmt", () => {
    const run = spawnSync(
      process.execPath,
      [
        "--no-env-file",
        "-e",
        'console.log(JSON.stringify(Bun.TOML.parse(require("node:fs").readFileSync("bunfig.toml", "utf8"))))',
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: testEnv({ HOME: process.env["HOME"] }),
      },
    );
    expect(run.status, run.stderr).toBe(0);
    const parsed = JSON.parse(run.stdout) as { fmt: unknown };
    expect(parsed.fmt).toEqual({
      ignorePatterns: ["guard-git/", "gen/", "LEGAL.md"],
    });
  });

  const tracked = (): string[] => {
    const ls = spawnSync("git", ["ls-files", "-z"], {
      cwd: root,
      encoding: "utf8",
      env: testEnv({ HOME: process.env["HOME"] }),
    });
    expect(ls.status, ls.stderr).toBe(0);
    return ls.stdout.split("\0").filter((f) => f !== "");
  };

  it("[SCHEMA-008] no tracked file at any depth, and no package.json key or dependency, configures a formatter that bun fmt would read", () => {
    const files = tracked();
    expect(files).toContain("package.json");
    expect(formatterConfigFiles(files)).toEqual([]);
    for (const file of files.filter(
      (f) => !f.startsWith("guard-git/") && /(^|\/)package\.json$/.test(f),
    )) {
      expect(
        formatterSettings(
          JSON.parse(readFileSync(join(root, file), "utf8")) as Record<
            string,
            unknown
          >,
        ),
        file,
      ).toEqual([]);
    }
  });

  it.each([
    ".editorconfig",
    "a/.prettierrc",
    "a/b/.prettierrc.json",
    "prettier.config.mjs",
    ".prettierignore",
    ".oxfmtrc.jsonc",
    "x/oxfmt.config.ts",
  ])("[SCHEMA-008] the formatter-config rule rejects %s", (file) => {
    expect(formatterConfigFiles(["README.md", file])).toEqual([file]);
  });

  it("[SCHEMA-008] the formatter-config rule skips guard-git/ and accepts look-alikes", () => {
    expect(
      formatterConfigFiles([
        "guard-git/.editorconfig",
        "docs/editorconfig.md",
        "src/prettier.ts",
        "bunfig.toml",
      ]),
    ).toEqual([]);
  });

  it.each([
    ["a prettier key", { prettier: {} }],
    ["prettier", { devDependencies: { prettier: "3" } }],
    ["a prettier plugin", { dependencies: { "prettier-plugin-x": "1" } }],
    [
      "a scoped prettier package",
      { peerDependencies: { "@prettier/plugin-x": "1" } },
    ],
    ["oxfmt", { optionalDependencies: { oxfmt: "1" } }],
  ])(
    "[SCHEMA-008] the formatter-setting rule rejects %s",
    (_name, manifest) => {
      expect(formatterSettings(manifest)).not.toEqual([]);
    },
  );

  it("[SCHEMA-008] the formatter-setting rule accepts other packages", () => {
    expect(
      formatterSettings({ devDependencies: { prettify: "1", oxlint: "1" } }),
    ).toEqual([]);
  });

  it("[SCHEMA-008] the Oxlint commands of lint and format skip guard-git/, which holds a config of its own", () => {
    for (const script of ["lint", "format"]) {
      const command = /\boxlint ([^&\x27]+)/.exec(pkg.scripts[script])![1];
      const args = command.split(" ").filter((a) => a !== "" && a !== "--fix");
      const res = oxlint(root, [...args, "--debug=files"]);
      expect(res.status, res.stderr).toBe(0);
      const files = res.stdout.split("\n").filter((f) => f !== "");
      expect(files, script).toContain("scripts/cli.mjs");
      expect(
        files.filter((f) => f.startsWith("guard-git/")),
        script,
      ).toEqual([]);
    }
  });

  it("[SCHEMA-008] bun fmt lists no file under an ignored path and does list README.md", () => {
    const listed = spawnSync(
      process.execPath,
      ["--no-env-file", "fmt", "--list-files", "."],
      {
        cwd: root,
        encoding: "utf8",
        env: testEnv({ HOME: process.env["HOME"] }),
      },
    );
    expect(listed.status, listed.stderr).toBe(0);
    const files = listed.stdout.split("\n").filter((f) => f !== "");
    expect(
      files.filter(
        (f) =>
          f.startsWith("guard-git/") ||
          f.startsWith("gen/") ||
          f === "LEGAL.md",
      ),
    ).toEqual([]);
    expect(files).toContain("README.md");
  });

  it("[SCHEMA-008] oxlint and tsrs are exact devDependencies, and type-aware rules run on tsrs-lint, not oxlint-tsgolint", () => {
    // bun.lock is JSON with trailing commas.
    const lock = readFileSync(join(root, "bun.lock"), "utf8");
    const { packages } = JSON.parse(lock.replace(/,(?=\s*[\]}])/g, "")) as {
      packages: Record<string, [string]>;
    };
    for (const name of ["oxlint", "tsrs"]) {
      const version = pkg.devDependencies[name];
      expect(isExactlyLocked(name, version, packages[name][0]), name).toBe(
        true,
      );
    }
    expect(pkg.devDependencies["oxlint-tsgolint"]).toBeUndefined();
  });

  it("[SCHEMA-008] a range, or a version the lockfile does not resolve to, is not exact", () => {
    expect(isExactlyLocked("a", "1.2.3", "a@1.2.3")).toBe(true);
    expect(isExactlyLocked("a", "1.2.3-rc.1", "a@1.2.3-rc.1")).toBe(true);
    for (const range of ["^1.2.3", "~1.2.3", ">=1.2.3", "1.2", "1.x", "*"])
      expect(isExactlyLocked("a", range, `a@${range}`), range).toBe(false);
    expect(isExactlyLocked("a", "1.2.3", "a@1.2.4")).toBe(false);
  });

  it("[SCHEMA-008] typecheck runs tsrs in default mode", () => {
    expect(pkg.scripts["typecheck"]).toBe("tsrs --noEmit -p tsconfig.json");
  });

  it("[SCHEMA-008] no tracked package.json outside guard-git names typescript or oxlint-tsgolint", () => {
    const ls = spawnSync("git", ["ls-files", "-z", "--", "*package.json"], {
      cwd: root,
      encoding: "utf8",
      env: testEnv({ HOME: process.env["HOME"] }),
    });
    expect(ls.status).toBe(0);
    const manifests = ls.stdout
      .split("\0")
      .filter((f) => f !== "" && !f.startsWith("guard-git/"));
    expect(manifests).toContain("package.json");
    for (const file of manifests) {
      const m = JSON.parse(readFileSync(join(root, file), "utf8")) as Record<
        string,
        unknown
      >;
      expect(forbiddenDependencies(m), file).toEqual([]);
    }
  });

  it.each([
    ["a typescript dependency", { devDependencies: { typescript: "^6" } }],
    ["a typescript range", { dependencies: { typescript: ">=6" } }],
    ["a wildcard typescript", { peerDependencies: { typescript: "*" } }],
    [
      "an optional typescript",
      { optionalDependencies: { typescript: "7.0.2" } },
    ],
    ["oxlint-tsgolint", { devDependencies: { "oxlint-tsgolint": "1.0.0" } }],
    ["a typescript override", { overrides: { typescript: "7.0.2" } }],
    [
      "a nested typescript override",
      { overrides: { foo: { typescript: "7.0.2" } } },
    ],
    ["a typescript resolution", { resolutions: { "**/typescript": "7.0.2" } }],
    ["a catalog entry", { catalog: { typescript: "7.0.2" } }],
    ["a named catalog entry", { catalogs: { x: { typescript: "7.0.2" } } }],
    [
      "a workspaces catalog entry",
      { workspaces: { catalog: { typescript: "7.0.2" } } },
    ],
    [
      "a workspaces named catalog entry",
      { workspaces: { catalogs: { x: { "oxlint-tsgolint": "1" } } } },
    ],
    [
      "an npm: typescript alias value",
      { devDependencies: { ts: "npm:typescript@7.0.2" } },
    ],
    ["an npm: alias in a catalog", { catalog: { ts: "npm:typescript@7" } }],
    [
      "an object value under a typescript key",
      { overrides: { typescript: { ".": "7.0.2" } } },
    ],
    [
      "an npm: typescript alias with no version",
      { devDependencies: { foo: "npm:typescript" } },
    ],
    [
      "an npm: oxlint-tsgolint alias with no version",
      { devDependencies: { foo: "npm:oxlint-tsgolint" } },
    ],
    [
      "a typescript key scoped by a parent",
      { overrides: { "foo>typescript": "7.0.2" } },
    ],
  ])("[SCHEMA-008] the manifest rule rejects %s", (_name, manifest) => {
    expect(forbiddenDependencies(manifest)).not.toEqual([]);
  });

  it("[SCHEMA-008] the manifest rule accepts a manifest that names neither", () => {
    expect(
      forbiddenDependencies({
        devDependencies: { tsrs: "7.1.0-rc.5" },
        overrides: { foo: "1" },
        catalog: { bar: "2" },
      }),
    ).toEqual([]);
  });

  it("[SCHEMA-008] the config turns on correctness, the TypeScript plugin and the type-aware rules", () => {
    expect(config.categories["correctness"]).toBe("error");
    expect(config.plugins).toContain("typescript");
    for (const name of TYPE_AWARE)
      expect(config.rules[`typescript/${name}`], name).toBe("error");
    expect(levelOf(config.rules["no-unused-vars"])).toBe("error");
    expect(config.rules["typescript/no-explicit-any"]).toBe("error");
    const ts = config.overrides.find((o) => o.files.includes("**/*.ts"));
    expect(ts?.rules["prefer-const"]).toBe("error");
    expect(config.jsPlugins).toEqual(["./guard-git/oxlint-scanner.mjs"]);
    expect(config.rules["guard-git/scanner-agrees"]).toBe("error");
  });

  it("[SCHEMA-008] the top-level rules are exactly the pinned list, with their levels", () => {
    const enabled = Object.entries(config.rules).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    expect(enabled).toEqual(TOP_RULES);
  });

  it("[SCHEMA-008] the base rules match the other repos' rule set", () => {
    expect(config.rules).toEqual(base.rules);
    expect(tsOverride(config)?.rules).toEqual(tsOverride(base)?.rules);
    expect(tsOverride(config)?.files).toEqual(tsOverride(base)?.files);
  });

  it("[SCHEMA-008] the installed Oxlint reports code that guard-git's source scanner misreads, in JS and TS files", () => {
    const dir = oxlintDir();
    // The scanner takes `< b, c >` for type arguments, so the inner arrow function's body ends too late.
    const js = "export const f = (b, c, d) => [(a) => a < b, c > [d]];\n";
    const ts =
      "export const f = (b: number, c: number, d: number) => [(a: number) => a < b, c > [d]];\n";
    writeFileSync(join(dir, "misread.mjs"), js);
    writeFileSync(join(dir, "misread.ts"), ts);
    const res = oxlint(dir, [
      "--type-aware",
      "--disable-nested-config",
      "--format=json",
      "misread.mjs",
      "misread.ts",
    ]);
    expect(res.status, res.stdout + res.stderr).toBe(1);
    const { diagnostics } = JSON.parse(res.stdout) as {
      diagnostics: { code?: string; filename: string }[];
    };
    expect(
      diagnostics
        .filter((d) => d.code === "guard-git(scanner-agrees)")
        .map((d) => d.filename)
        .sort(),
    ).toEqual(["misread.mjs", "misread.ts"]);
  });

  it("[SCHEMA-008] a rule has options only when a test pins what they do", () => {
    const all = [config, base].flatMap((c) => [
      c.rules,
      ...c.overrides.map((o) => o.rules),
    ]);
    expect([...new Set(all.flatMap(optionRules))].sort()).toEqual(WITH_OPTIONS);
    expect(
      offRules({
        a: 0,
        b: ["off"],
        c: ["error", {}],
        d: "error",
        e: ["warn"],
        f: "allow",
        g: 1,
        h: "warn",
        i: ["allow", {}],
        j: "deny",
        k: 2,
      }),
    ).toEqual(["a", "b", "e", "f", "g", "h", "i"]);
  });

  it.each([
    [
      "a variable",
      "_x",
      "Variable '_x' is declared but never used. Unused variables should match /^$/.",
    ],
    [
      "a parameter",
      "_b",
      "Parameter '_b' is declared but never used. Unused parameters should match /^$/.",
    ],
    [
      "a caught error",
      "_e",
      "Catch parameter '_e' is caught but never used. Unused caught errors should match /^$/.",
    ],
    [
      "a destructured property",
      "_y",
      "Variable '_y' is declared but never used. Unused variables should match /^$/.",
    ],
    [
      "a destructured element",
      "_first",
      "Variable '_first' is declared but never used. Unused variables should match /^$/.",
    ],
  ])(
    "[SCHEMA-008] no-unused-vars flags %s whose name starts with an underscore",
    (_what, _name, message) => {
      const dir = oxlintDir();
      writeFileSync(
        join(dir, "unused.ts"),
        [
          "const _x = 1;",
          "export function f(a: number, _b: number) {",
          "  return a;",
          "}",
          "try {",
          "  f(1, 2);",
          "} catch (_e) {",
          "  f(1, 3);",
          "}",
          "const { _y, ...rest } = { _y: 1, z: 2 };",
          "const [_first, second] = [1, 2];",
          "export { rest, second };",
          "",
        ].join("\n"),
      );
      const res = oxlint(dir, ["unused.ts"]);
      expect(res.status, res.stdout + res.stderr).toBe(1);
      expect(res.stdout.split("\n")).toContainEqual(
        `  x eslint(no-unused-vars): ${message}`,
      );
    },
  );

  it("[SCHEMA-008] no-unused-vars flags a value that is only used as a type", () => {
    const dir = oxlintDir();
    writeFileSync(
      join(dir, "type-only.ts"),
      "const x = 1;\nexport type T = typeof x;\n",
    );
    const res = oxlint(dir, ["type-only.ts"]);
    expect(res.status, res.stdout + res.stderr).toBe(1);
    expect(res.stdout.split("\n")).toContainEqual(
      "  x eslint(no-unused-vars): Variable is declared but only used as a type. Unused variables should match /^$/.",
    );
  });

  it.each([
    ["a template", "template.ts", "export const t = \x60a\u00a0b\x60;\n"],
    ["a regex", "regex.ts", "export const r = /a\u00a0b/;\n"],
    ["JSX text", "jsx.tsx", "export const j = <p>a\u00a0b</p>;\n"],
  ])(
    "[SCHEMA-008] no-irregular-whitespace flags a no-break space in %s",
    (_where, file, source) => {
      const dir = oxlintDir();
      writeFileSync(join(dir, file), source);
      const res = oxlint(dir, [file]);
      expect(res.status, file + res.stdout + res.stderr).toBe(1);
      expect(res.stdout.split("\n")).toContainEqual(
        "  x eslint(no-irregular-whitespace): Unexpected irregular whitespace",
      );
    },
  );

  it("[SCHEMA-008] Oxlint doesn't run the TypeScript-only comment, alias and reference rules on JavaScript", () => {
    const dir = oxlintDir();
    const source =
      '/// <reference path="./other.ts" />\n' +
      "export function f() {\n  // @ts-ignore\n  const self = this;\n  return self;\n}\n";
    writeFileSync(join(dir, "plain.mjs"), source);
    writeFileSync(join(dir, "typed.ts"), source);
    const js = oxlint(dir, ["plain.mjs"]);
    expect(js.status, js.stdout + js.stderr).toBe(0);
    const ts = oxlint(dir, ["typed.ts"]);
    expect(ts.status, ts.stdout + ts.stderr).toBe(1);
    const lines = ts.stdout.split("\n");
    expect(lines).toContainEqual(
      '  x typescript(ban-ts-comment): Use "@ts-expect-error" instead of @ts-ignore, as "@ts-ignore" will do nothing if the following line is error-free.',
    );
    expect(lines).toContainEqual(
      "  x typescript(no-this-alias): Unexpected aliasing of 'this' to local variable.",
    );
    expect(lines).toContainEqual(
      "  x typescript(triple-slash-reference): Do not use a triple slash reference for ./other.ts, use `import` style instead.",
    );
  });

  it("[SCHEMA-008] the config ignores generated and build output and the guard-git/ subtree, which lints itself", () => {
    expect(config.ignorePatterns).toEqual([
      "**/gen/",
      "guard-git/",
      "**/dist/",
      "**/build/",
      "**/.svelte-kit/",
      "**/node_modules/",
    ]);
  });

  it("[SCHEMA-008] every comment in the config is a whole line", () => {
    for (const line of rawLines) {
      if (wholeLineComment.test(line)) continue;
      expect(line, "a trailing comment").not.toMatch(
        /^[^"]*(?:"[^"]*"[^"]*)*\/\//,
      );
    }
  });

  it("[SCHEMA-008] a rule is turned off only for a guarded file or the workflow harness's evaluator, with a reason", () => {
    const generated = config.overrides.find((o) => o.files.includes("**/*.ts"));
    expect(generated).toBeDefined();
    expect(offRules(generated!.rules).sort()).toEqual([...TS_CHECKED].sort());
    expect(offRules(config.rules)).toEqual([]);

    const others = config.overrides.filter((o) => o !== generated);
    for (const override of others) {
      const isProtected = override.files.every((f) => PROTECTED.includes(f));
      const isHarness =
        override.files.length === 1 &&
        override.files[0] === "test/helpers/workflow.ts";
      expect(
        isProtected || isHarness,
        `override for ${override.files.join(", ")}`,
      ).toBe(true);
      if (isHarness)
        expect(override.rules).toEqual({ "typescript/no-implied-eval": "off" });
      // A `//` line sits directly above the override's opening brace.
      const filesLine = rawLines.findIndex((line) =>
        line.includes(JSON.stringify(override.files[0])),
      );
      expect(filesLine).toBeGreaterThan(1);
      const open = rawLines
        .slice(0, filesLine)
        .findLastIndex((line) => line.trim() === "{");
      expect(
        rawLines[open - 1],
        `a reason above ${override.files.join(", ")}`,
      ).toMatch(wholeLineComment);
    }
    expect(
      others.some(
        (o) =>
          o.files.length === 1 && o.files[0] === "test/helpers/workflow.ts",
      ),
    ).toBe(true);
  });

  it("[SCHEMA-008] type-aware Oxlint reports a floating promise", () => {
    const dir = mkdtempSync(join(tmpdir(), "oxlint-"));
    try {
      copyFileSync(join(root, ".oxlintrc.json"), join(dir, ".oxlintrc.json"));
      writeFileSync(
        join(dir, "tsconfig.json"),
        '{"compilerOptions":{"strict":true,"module":"nodenext","target":"es2023","noEmit":true},"include":["*.ts"]}',
      );
      writeFileSync(
        join(dir, "floating.ts"),
        "async function f(): Promise<void> {}\nf();\n",
      );
      symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
      symlinkSync(join(root, "guard-git"), join(dir, "guard-git"));
      // Oxlint starts the `tsrs-lint` launcher (`#!/usr/bin/env node`) as a child; only `bun run` puts Bun's `node` link first on its PATH.
      const res = spawnSync(
        process.execPath,
        [
          "--no-env-file",
          "run",
          "--bun",
          "oxlint",
          "--type-aware",
          "floating.ts",
        ],
        {
          cwd: dir,
          encoding: "utf8",
          env: testEnv({ HOME: process.env["HOME"] }),
        },
      );
      expect(res.status, res.stdout + res.stderr).toBe(1);
      expect(res.stdout.split("\n")).toContainEqual(
        "  x typescript(no-floating-promises): Promises must be awaited, add void operator to ignore.",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
