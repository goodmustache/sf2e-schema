// Tests for docs/specs/release.md (RELEASE-005, RELEASE-006).
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { parseVersionInfo } from "../scripts/delta.mjs";
import { buildSite } from "../scripts/build-site.mjs";
import { escapeForLog } from "../scripts/cli.mjs";
import { testEnv } from "./helpers/env.js";
import { cupParagraph } from "./helpers/legal.js";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const repoRoot = join(import.meta.dirname, "..");
const script = join(repoRoot, "scripts", "build-site.mjs");
const SHA = "0123456789abcdef0123456789abcdef01234567";
const dirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** A root with package.json and gen/jsonschema holding the given files. */
function fakeRoot(
  files: Record<string, string> = {
    "a.jsonschema.json": "{}",
    "b.jsonschema.strict.json": '{"x":1}',
  },
): string {
  const root = tempDir("site-root-");
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "x", version: "1.2.3" }),
  );
  mkdirSync(join(root, "gen", "jsonschema"), { recursive: true });
  for (const [n, c] of Object.entries(files))
    writeFileSync(join(root, "gen", "jsonschema", n), c);
  return root;
}

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("buildSite", () => {
  it("[RELEASE-005] copies the schemas into v1/ and writes version.json", () => {
    const root = fakeRoot();
    const out = join(tempDir("site-out-"), "site");
    buildSite({ channel: "semver", commit: SHA, root, out });
    expect(readdirSync(join(out, "v1")).sort()).toEqual([
      "a.jsonschema.json",
      "b.jsonschema.strict.json",
    ]);
    expect(
      readFileSync(join(out, "v1", "b.jsonschema.strict.json"), "utf8"),
    ).toBe('{"x":1}');
    expect(JSON.parse(readFileSync(join(out, "version.json"), "utf8"))).toEqual(
      {
        channel: "semver",
        version: "1.2.3",
        commit: SHA,
        upstreams: {},
      },
    );
  });

  it("[RELEASE-005] version.json is accepted by parseVersionInfo", () => {
    const out = join(tempDir("site-out-"), "site");
    buildSite({ channel: "delta", commit: SHA, root: fakeRoot(), out });
    expect(
      parseVersionInfo(readFileSync(join(out, "version.json"), "utf8")),
    ).toEqual({
      channel: "delta",
      version: "1.2.3",
      commit: SHA,
      upstreams: {},
    });
  });

  it("[RELEASE-005] builds the schemas of the working directory when root is omitted", () => {
    const root = fakeRoot({ "m.json": "{}", "n.json": "{}" });
    const out = join(tempDir("site-out-"), "site");
    const prev = process.cwd();
    process.chdir(root);
    try {
      buildSite({ channel: "delta", commit: SHA, out });
    } finally {
      process.chdir(prev);
    }
    expect(readdirSync(join(out, "v1")).sort()).toEqual(["m.json", "n.json"]);
  });

  it("[RELEASE-005] lists the schemas sorted with relative links", () => {
    const root = fakeRoot({ "z.json": "{}", "a.json": "{}", "m.json": "{}" });
    const out = join(tempDir("site-out-"), "site");
    buildSite({ channel: "delta", commit: SHA, root, out });
    const html = readFileSync(join(out, "index.html"), "utf8");
    const hrefs = [...html.matchAll(/href="(v1\/[^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(["v1/a.json", "v1/m.json", "v1/z.json"]);
  });

  it("[RELEASE-005] names the channel in the index", () => {
    const root = fakeRoot();
    const semver = join(tempDir("site-out-"), "s");
    buildSite({ channel: "semver", commit: SHA, root, out: semver });
    const sHtml = readFileSync(join(semver, "index.html"), "utf8");
    expect(sHtml).toContain("version 1.2.3");
    expect(sHtml).not.toContain("the latest <code>main</code>");
    const delta = join(tempDir("site-out-"), "d");
    buildSite({ channel: "delta", commit: SHA, root, out: delta });
    const dHtml = readFileSync(join(delta, "index.html"), "utf8");
    expect(dHtml).toContain("the latest <code>main</code>");
    expect(dHtml).not.toContain("version 1.2.3");
  });

  it("[RELEASE-005] carries the Community Use notice and ORC link", () => {
    const out = join(tempDir("site-out-"), "site");
    buildSite({ channel: "semver", commit: SHA, root: fakeRoot(), out });
    const html = readFileSync(join(out, "index.html"), "utf8");
    expect(html).toContain(`<p>${cupParagraph(repoRoot)}</p>`);
    expect(html).toContain(
      '<a href="https://github.com/goodmustache/sf2e-schema/blob/main/LEGAL.md">LEGAL.md</a> for the ORC notice and attribution',
    );
  });

  it("[RELEASE-005] works when out is absent or an existing empty directory", () => {
    const root = fakeRoot();
    const base = tempDir("site-out-");
    buildSite({
      channel: "delta",
      commit: SHA,
      root,
      out: join(base, "new", "site"),
    });
    expect(existsSync(join(base, "new", "site", "version.json"))).toBe(true);
    const empty = join(base, "empty");
    mkdirSync(empty);
    buildSite({ channel: "delta", commit: SHA, root, out: empty });
    expect(existsSync(join(empty, "version.json"))).toBe(true);
  });

  it("[RELEASE-005] refuses a non-empty out and leaves its contents untouched", () => {
    const root = fakeRoot();
    const snapshot = () =>
      readdirSync(root, { recursive: true, encoding: "utf8" }).sort();
    const before = snapshot();
    for (const out of [
      root,
      join(root, "gen"),
      join(root, "gen", "jsonschema"),
    ]) {
      expect(() =>
        buildSite({ channel: "delta", commit: SHA, root, out }),
      ).toThrow(
        new Error(
          `out ${escapeForLog(resolve(out))} must be absent or an empty directory`,
        ),
      );
    }
    expect(snapshot()).toEqual(before);
    expect(
      readFileSync(
        join(root, "gen", "jsonschema", "a.jsonschema.json"),
        "utf8",
      ),
    ).toBe("{}");

    const stale = tempDir("site-out-");
    writeFileSync(join(stale, "old.txt"), "x");
    expect(() =>
      buildSite({ channel: "delta", commit: SHA, root, out: stale }),
    ).toThrow(
      new Error(
        `out ${escapeForLog(resolve(stale))} must be absent or an empty directory`,
      ),
    );
    expect(readdirSync(stale)).toEqual(["old.txt"]);
  });

  it("[RELEASE-005] refuses an out reached through a symlink to the root's parent", () => {
    const base = tempDir("site-link-");
    const real = join(base, "real");
    mkdirSync(real);
    const root = join(real, "proj");
    mkdirSync(join(root, "gen", "jsonschema"), { recursive: true });
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ version: "1.2.3" }),
    );
    writeFileSync(join(root, "gen", "jsonschema", "a.json"), "{}");
    const alias = join(base, "alias");
    symlinkSync(real, alias);
    expect(() =>
      buildSite({
        channel: "delta",
        commit: SHA,
        root: join(alias, "proj"),
        out: real,
      }),
    ).toThrow(
      new Error(
        `out ${escapeForLog(real)} must be absent or an empty directory`,
      ),
    );
    expect(
      readFileSync(join(root, "gen", "jsonschema", "a.json"), "utf8"),
    ).toBe("{}");
    expect(existsSync(join(root, "package.json"))).toBe(true);
  });

  it.each(["inside the root", "outside the root"])(
    "[RELEASE-005] refuses an out that is a file and leaves it unchanged (%s)",
    (where) => {
      const root = fakeRoot();
      const out =
        where === "inside the root"
          ? join(root, "notes.txt")
          : join(tempDir("site-out-"), "f");
      writeFileSync(out, "keep", { flag: "w" });
      expect(() =>
        buildSite({ channel: "delta", commit: SHA, root, out }),
      ).toThrow(
        new Error(
          `out ${escapeForLog(resolve(out))} must be absent or an empty directory`,
        ),
      );
      expect(readFileSync(out, "utf8")).toBe("keep");
    },
  );

  it("[RELEASE-005] fails clearly when gen/jsonschema is missing", () => {
    const root = tempDir("site-root-");
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ version: "1.0.0" }),
    );
    const out = join(tempDir("site-out-"), "site");
    expect(() =>
      buildSite({ channel: "delta", commit: SHA, root, out }),
    ).toThrow(new Error("no files in gen/jsonschema"));
    expect(existsSync(out)).toBe(false);
  });

  it("[RELEASE-005] rejects bad input before writing anything", () => {
    const root = fakeRoot();
    const base = tempDir("site-out-");
    const out = join(base, "site");
    expect(() =>
      // @ts-expect-error unknown channel
      buildSite({ channel: "beta", commit: SHA, root, out }),
    ).toThrow(new Error('unknown channel "beta"'));
    expect(() =>
      buildSite({ channel: "delta", commit: "abc", root, out }),
    ).toThrow(
      new Error('commit must be 40 lowercase hex characters, got "abc"'),
    );
    expect(() =>
      buildSite({ channel: "delta", commit: SHA.toUpperCase(), root, out }),
    ).toThrow(
      new Error(
        `commit must be 40 lowercase hex characters, got "${SHA.toUpperCase()}"`,
      ),
    );
    const empty = tempDir("site-root-");
    writeFileSync(
      join(empty, "package.json"),
      JSON.stringify({ version: "1.0.0" }),
    );
    mkdirSync(join(empty, "gen", "jsonschema"), { recursive: true });
    writeFileSync(join(empty, "gen", "jsonschema", "readme.txt"), "");
    expect(() =>
      buildSite({ channel: "delta", commit: SHA, root: empty, out }),
    ).toThrow(new Error("no files in gen/jsonschema"));
    expect(existsSync(out)).toBe(false);
  });

  const parseError = (() => {
    try {
      JSON.parse("{ nope");
    } catch (e) {
      return (e as Error).message;
    }
  })();
  it.each([
    ["{ nope", `package.json is not valid JSON: ${escapeForLog(parseError)}`],
    ["null", 'version "undefined" is not X.Y.Z without leading zeros'],
    [
      '{"version":["1.2.3"]}',
      'version "1.2.3" is not X.Y.Z without leading zeros',
    ],
    [
      '{"version":"1.2.3\\n::error::x"}',
      `version ${escapeForLog("1.2.3\n::error::x")} is not X.Y.Z without leading zeros`,
    ],
    [
      '{"version":"01.2.3"}',
      'version "01.2.3" is not X.Y.Z without leading zeros',
    ],
  ])(
    "[RELEASE-005] writes nothing when package.json has no X.Y.Z version (%j)",
    (text, message) => {
      const root = fakeRoot();
      writeFileSync(join(root, "package.json"), text);
      const out = join(tempDir("site-out-"), "site");
      expect(() =>
        buildSite({ channel: "delta", commit: SHA, root, out }),
      ).toThrow(new Error(message));
      expect(existsSync(out)).toBe(false);
    },
  );

  it("[RELEASE-006] links to the default repository when none is given", () => {
    const out = join(tempDir("site-out-"), "site");
    buildSite({ channel: "delta", commit: SHA, root: fakeRoot(), out });
    const html = readFileSync(join(out, "index.html"), "utf8");
    expect(html).toContain("https://github.com/goodmustache/sf2e-schema");
  });

  it("[RELEASE-006] links only to the given repository", () => {
    const out = join(tempDir("site-out-"), "site");
    buildSite({
      channel: "delta",
      commit: SHA,
      root: fakeRoot(),
      repository: "acme/fork",
      out,
    });
    const html = readFileSync(join(out, "index.html"), "utf8");
    expect(html).toContain("https://github.com/acme/fork/blob/main/LEGAL.md");
    expect(html).toContain('href="https://github.com/acme/fork"');
    expect(html).not.toContain("goodmustache");
  });

  it.each(['a/b"><script>', "acme", "a/b/c", "a b/c"])(
    "[RELEASE-006] rejects a malformed repository before writing (%j)",
    (repository) => {
      const root = fakeRoot();
      const out = join(tempDir("site-out-"), "site");
      expect(() =>
        buildSite({ channel: "delta", commit: SHA, root, repository, out }),
      ).toThrow(
        new Error(
          `repository must be owner/name, got ${escapeForLog(repository)}`,
        ),
      );
      expect(existsSync(out)).toBe(false);
    },
  );

  it("[RELEASE-006] escapes file names in the index", () => {
    const root = fakeRoot({ "a&b.json": "{}" });
    const out = join(tempDir("site-out-"), "site");
    buildSite({ channel: "delta", commit: SHA, root, out });
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain(
      '<a href="v1/a&amp;b.json">v1/a&amp;b.json</a>',
    );
  });
});

describe("build-site CLI", () => {
  function run(args: string[], env: NodeJS.ProcessEnv, cwd: string) {
    return spawnSync(process.execPath, ["--no-env-file", script, ...args], {
      cwd,
      env: testEnv(env),
      encoding: "utf8",
    });
  }

  it("[RELEASE-006] builds from the current directory with GITHUB_REPOSITORY", () => {
    const root = fakeRoot();
    const out = join(tempDir("site-out-"), "site");
    const r = run(
      ["--channel", "delta", "--commit", SHA, "--out", out],
      testEnv({ GITHUB_REPOSITORY: "acme/fork" }),
      root,
    );
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain(
      "https://github.com/acme/fork",
    );
  });

  it("[RELEASE-006] treats an empty GITHUB_REPOSITORY as unset", () => {
    const root = fakeRoot();
    const out = join(tempDir("site-out-"), "site");
    const r = run(
      ["--channel", "delta", "--commit", SHA, "--out", out],
      testEnv({ GITHUB_REPOSITORY: "" }),
      root,
    );
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain(
      "https://github.com/goodmustache/sf2e-schema",
    );
  });

  it("[RELEASE-005] fails with a clear message on a missing option", () => {
    const root = fakeRoot();
    const r = run(["--channel", "delta", "--commit", SHA], testEnv(), root);
    expect(r.status).toBe(1);
    expect(r.stderr).toBe("build-site: missing --out\n");
  });

  it.each([
    ["a missing value", () => ["--channel", "delta", "--commit", SHA, "--out"]],
    [
      "a flag as a value",
      (out: string) => ["--channel", "--commit", SHA, "--out", out],
    ],
    [
      "an unknown flag",
      (out: string) => [
        "--channel",
        "delta",
        "--commit",
        SHA,
        "--out",
        out,
        "--bogus",
        "x",
      ],
    ],
  ])("[RELEASE-005] exits 1 on %s and writes nothing", (_n, args) => {
    const root = fakeRoot();
    const out = join(tempDir("site-out-"), "site");
    const r = run(args(out), testEnv(), root);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(existsSync(out)).toBe(false);
  });

  it("[RELEASE-005] fails on an unknown channel", () => {
    const root = fakeRoot();
    const out = join(tempDir("site-out-"), "site");
    const r = run(
      ["--channel", "beta", "--commit", SHA, "--out", out],
      testEnv(),
      root,
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('build-site: unknown channel "beta"\n');
    expect(existsSync(out)).toBe(false);
  });
});
