// Tests for docs/specs/release.md (RELEASE-004 and RELEASE-005).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { escapeForLog } from "../scripts/cli.mjs";
import {
  latestBuild,
  needsDelta,
  parseAssetName,
  parseVersionInfo,
  uploadedNames,
} from "../scripts/delta.mjs";
import { NETWORK_TEST_ENV, networkNames, testEnv } from "./helpers/env.js";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const script = join(import.meta.dirname, "..", "scripts", "delta.mjs");
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const info = (over: Record<string, unknown> = {}) => ({
  channel: "delta" as const,
  version: "1.2.3",
  commit: A,
  upstreams: {},
  ...over,
});

describe("parseVersionInfo [RELEASE-005]", () => {
  it("accepts delta and semver info", () => {
    expect(parseVersionInfo(JSON.stringify(info()))).toEqual(info());
    expect(
      parseVersionInfo(JSON.stringify(info({ channel: "semver" })))?.channel,
    ).toBe("semver");
  });

  it("accepts upstreams of the documented shape", () => {
    const upstreams = { data: { repo: "o/data", ref: "main", commit: B } };
    expect(
      parseVersionInfo(JSON.stringify(info({ upstreams })))?.upstreams,
    ).toEqual(upstreams);
  });

  it.each([
    ["undefined", undefined],
    ["invalid JSON", "{nope"],
    ["not an object", "[]"],
    ["wrong channel", JSON.stringify(info({ channel: "beta" }))],
    ["short commit", JSON.stringify(info({ commit: "abc123" }))],
    ["uppercase commit", JSON.stringify(info({ commit: "A".repeat(40) }))],
    ["bad version", JSON.stringify(info({ version: "01.2.3" }))],
    [
      "missing upstreams",
      JSON.stringify({ channel: "delta", version: "1.2.3", commit: A }),
    ],
    [
      "upstream without commit",
      JSON.stringify(info({ upstreams: { d: { repo: "o/d", ref: "main" } } })),
    ],
    [
      "upstream bad commit",
      JSON.stringify(
        info({ upstreams: { d: { repo: "o/d", ref: "main", commit: "x" } } }),
      ),
    ],
  ])("rejects %s", (_name, text) => {
    expect(parseVersionInfo(text)).toBeUndefined();
  });
});

const build = (
  sha: string,
  run: number | string,
  attempt: number | string,
): [string, string, string] => [
  `site-${sha}-${run}-${attempt}.tar.gz`,
  `version-${sha}-${run}-${attempt}.json`,
  `sf2e-schema-${sha}-${run}-${attempt}.tar.gz`,
];

describe("parseAssetName [RELEASE-004]", () => {
  it("reads the kind, commit, run and attempt", () => {
    expect(parseAssetName(`site-${A}-12-3.tar.gz`)).toEqual({
      kind: "site",
      sha: A,
      run: 12,
      attempt: 3,
    });
    expect(parseAssetName(`version-${A}-12-3.json`)).toEqual({
      kind: "version",
      sha: A,
      run: 12,
      attempt: 3,
    });
    expect(parseAssetName(`sf2e-schema-${A}-12-3.tar.gz`)).toEqual({
      kind: "bundle",
      sha: A,
      run: 12,
      attempt: 3,
    });
  });

  it.each([
    `site-${A}-1-1.tar.gz\n::error::x`,
    `x\nsite-${A}-1-1.tar.gz`,
    `x\n::error::y\nsite-${A}-1-1.tar.gz\n`,
    "site-1-1.tar.gz\nx",
  ])("ignores a name with a line break (%j)", (name) => {
    expect(parseAssetName(name)).toBeUndefined();
    expect(
      latestBuild(
        [name, `version-${A}-1-1.json`, `sf2e-schema-${A}-1-1.tar.gz`],
        A,
      ),
    ).toBeUndefined();
  });

  it("reads a semver rebuild's site, which has no commit", () => {
    expect(parseAssetName("site-12-3.tar.gz")).toEqual({
      kind: "site",
      sha: undefined,
      run: 12,
      attempt: 3,
    });
  });

  it.each([
    "site.tar.gz",
    `site-${A}.tar.gz`,
    `version-${A}.json`,
    `site-${A}-012-1.tar.gz`,
    `site-${A}-1-01.tar.gz`,
    `site-${A}-1-1.json`,
    `version-${A}-1-1.tar.gz`,
    `site-${A}-1.tar.gz`,
    `site-${A}-a-1.tar.gz`,
    `site-${A}-1-1.tar.gz.sig`,
    `site-${"A".repeat(40)}-1-1.tar.gz`,
    `site-abc-1-1.tar.gz`,
    "sf2e-schema-v1.0.0.tar.gz",
    "other-1-1.tar.gz",
  ])("ignores %s", (name) => {
    expect(parseAssetName(name)).toBeUndefined();
  });
});

describe("asset names that are not strings [RELEASE-009]", () => {
  it.each([null, 7, ["site-x"], { name: "x" }])(
    "parseAssetName throws on %j, as the workflow's jq does",
    (name: unknown) => {
      expect(() => parseAssetName(name as string)).toThrow(
        new Error(
          `an asset name must be a string, got ${escapeForLog(String(name))}`,
        ),
      );
    },
  );

  it("latestBuild throws on a name that is not a string", () => {
    expect(() =>
      latestBuild([...build(A, 1, 1), 7 as unknown as string], A),
    ).toThrow(new Error('an asset name must be a string, got "7"'));
  });
});

describe("uploadedNames [RELEASE-004]", () => {
  it("drops assets whose state is not uploaded and keeps those with a null or no state", () => {
    const assets = [
      { name: "a", state: "uploaded" },
      { name: "b", state: "starter" },
      { name: "c" },
      { name: "d", state: null },
    ];
    expect(uploadedNames(assets)).toEqual(["a", "c", "d"]);
  });

  it.each([null, "x", 7, ["a"]])(
    "[RELEASE-009] throws on an asset %j that is not an object, as the workflow's jq does",
    (a) => {
      expect(() =>
        uploadedNames([{ name: "a" }, a as unknown as { name: string }]),
      ).toThrow(
        new Error(`an asset must be an object, got ${escapeForLog(String(a))}`),
      );
    },
  );
});

describe("latestBuild [RELEASE-004]", () => {
  it("returns the three names and the id of a complete build", () => {
    const [site, version, schema] = build(A, 5, 1);
    expect(latestBuild([schema, site, version], A)).toEqual({
      run: 5,
      attempt: 1,
      id: "5-1",
      site,
      version,
      schema,
    });
  });

  it("compares the run and attempt numerically, not as text", () => {
    const names = [...build(A, 9, 1), ...build(A, 10, 1)];
    expect(latestBuild(names, A)?.id).toBe("10-1");
    expect(latestBuild([...build(A, 4, 9), ...build(A, 4, 10)], A)?.id).toBe(
      "4-10",
    );
  });

  it("a higher run beats a higher attempt", () => {
    expect(latestBuild([...build(A, 3, 8), ...build(A, 4, 1)], A)?.id).toBe(
      "4-1",
    );
  });

  it("does not lose precision on run ids above 2^31", () => {
    const names = [...build(A, 9007199254, 1), ...build(A, 9007199255, 1)];
    expect(latestBuild(names, A)?.id).toBe("9007199255-1");
    const big = [
      ...build(A, "9007199254740993", 1),
      ...build(A, "9007199254740992", 1),
    ];
    expect(latestBuild(big, A)?.id).toBe("9007199254740993-1");
    expect(
      latestBuild([...build(A, 3000000000, 1), ...build(A, 2999999999, 5)], A)
        ?.id,
    ).toBe("3000000000-1");
  });

  it("falls back to the older complete build when a newer one is incomplete", () => {
    const newer = build(A, 7, 1).slice(0, 2);
    expect(latestBuild([...build(A, 6, 1), ...newer], A)?.id).toBe("6-1");
  });

  it("is undefined when every build is incomplete", () => {
    expect(
      latestBuild(
        [...build(A, 6, 1).slice(1), ...build(A, 7, 1).slice(0, 2)],
        A,
      ),
    ).toBeUndefined();
    expect(latestBuild([], A)).toBeUndefined();
  });

  it("only uses the commit's own assets", () => {
    expect(latestBuild(build(B, 9, 1), A)).toBeUndefined();
    expect(latestBuild([...build(A, 1, 1), ...build(B, 9, 1)], A)?.id).toBe(
      "1-1",
    );
  });

  it("does not mix names of different builds", () => {
    const [site] = build(A, 2, 1);
    const [, version] = build(A, 2, 2);
    const [, , schema] = build(A, 2, 3);
    expect(latestBuild([site, version, schema], A)).toBeUndefined();
  });

  it("ignores malformed and old-style names", () => {
    const old = [
      `site-${A}.tar.gz`,
      `version-${A}.json`,
      `sf2e-schema-${A}.tar.gz`,
    ];
    expect(latestBuild(old, A)).toBeUndefined();
    expect(
      latestBuild([...old, ...build(A, "01", 1), ...build(A, 1, 1)], A)?.id,
    ).toBe("1-1");
  });
});

describe("needsDelta [RELEASE-004]", () => {
  const base = { head: A, deltaCommit: A, info: info(), upstreams: {} };

  it.each(["push", "workflow_dispatch"])("always builds on %s", (event) => {
    expect(needsDelta({ ...base, event })).toBe(true);
    expect(needsDelta({ event, head: A, upstreams: {} })).toBe(true);
  });

  it("does not build a current schedule", () => {
    expect(needsDelta({ ...base, event: "schedule" })).toBe(false);
  });

  it("builds a schedule when the tag is missing or not at head", () => {
    expect(
      needsDelta({ ...base, event: "schedule", deltaCommit: undefined }),
    ).toBe(true);
    expect(needsDelta({ ...base, event: "schedule", deltaCommit: B })).toBe(
      true,
    );
  });

  it("builds a schedule when version info is missing or names another commit", () => {
    expect(needsDelta({ ...base, event: "schedule", info: undefined })).toBe(
      true,
    );
    expect(
      needsDelta({ ...base, event: "schedule", info: info({ commit: B }) }),
    ).toBe(true);
  });

  it("builds a schedule when an upstream differs or is absent", () => {
    const rec = { d: { repo: "o/d", ref: "main", commit: B } };
    const sched = {
      ...base,
      event: "schedule",
      info: info({ upstreams: rec }),
    };
    expect(needsDelta({ ...sched, upstreams: { d: B } })).toBe(false);
    expect(needsDelta({ ...sched, upstreams: { d: C } })).toBe(true);
    expect(needsDelta({ ...sched, upstreams: { d: B, e: C } })).toBe(true);
  });

  it("rejects an unknown event", () => {
    expect(() => needsDelta({ ...base, event: "pull_request" })).toThrow(
      new Error('unknown event "pull_request"'),
    );
  });
});

describe("delta.mjs plan [RELEASE-004]", () => {
  // A stub `gh` that logs its argv and answers from a JS function body.
  function run(
    answer: string,
    args: string[],
    env: Record<string, string> = {},
  ) {
    const dir = mkdtempSync(join(tmpdir(), "delta-"));
    dirs.push(dir);
    const log = join(dir, "calls.log");
    const gh = join(dir, "gh");
    writeFileSync(
      gh,
      `#!${process.execPath} --no-env-file
const fs = require("node:fs");
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, a.join(" ") + "\\n");
fs.writeFileSync(${JSON.stringify(join(dir, "cwd"))}, process.cwd());
fs.appendFileSync(${JSON.stringify(join(dir, "envs.log"))}, Object.keys(process.env).filter((k) => k !== "__CF_USER_TEXT_ENCODING").sort().join(" ") + "\\n");
const out = (s) => process.stdout.write(s);
const fail = (s) => { process.stderr.write(s + "\\n"); process.exit(1); };
${answer}
`,
    );
    chmodSync(gh, 0o755);
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", script, "plan", ...args],
      {
        cwd: dir,
        encoding: "utf8",
        env: testEnv({
          PATH: `${dir}${delimiter}${process.env["PATH"]}`,
          GH_REPO: "o/r",
          GH_TOKEN: "t",
          ...env,
        }),
      },
    );
    const calls = existsSync(log) ? readFileSync(log, "utf8") : "";
    const envs = existsSync(join(dir, "envs.log"))
      ? readFileSync(join(dir, "envs.log"), "utf8").trim().split("\n")
      : [];
    return {
      ...r,
      calls,
      envs,
      dir,
      cwd: existsSync(join(dir, "cwd"))
        ? readFileSync(join(dir, "cwd"), "utf8")
        : "",
    };
  }

  const NOT_FOUND = `fail("gh: Not Found (HTTP 404)");`;
  const REF = (type: string, sha: string) =>
    `out(JSON.stringify({ object: { type: "${type}", sha: "${sha}" } }));`;

  it("[RELEASE-006] --head is escaped in the error", () => {
    const r = run(`fail("must not be called");`, [
      "--event",
      "push",
      "--head",
      "a\nb\x1b[31m",
    ]);
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      String.raw`delta: --head must be 40 hex characters, got "a\nb\u001b[31m"` +
        "\n",
    );
    expect(r.stderr).not.toContain("\x1b");
    expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
  });

  it("runs from a directory of its own, not the repository", () => {
    const r = run(REF("commit", A), ["--event", "schedule", "--head", A]);
    expect(realpathSync(r.cwd)).toBe(realpathSync(r.dir));
  });

  it.each(["push", "workflow_dispatch"])(
    "push and workflow_dispatch build without calling gh (%j)",
    (event) => {
      const r = run(`fail("must not be called");`, [
        "--event",
        event,
        "--head",
        A,
      ]);
      expect(r.status).toBe(0);
      expect(r.stdout).toBe("build=true\n");
      expect(r.calls).toBe("");
    },
  );

  it("a 404 for the ref builds", () => {
    const r = run(NOT_FOUND, ["--event", "schedule", "--head", A]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("build=true\n");
    expect(r.calls).toContain("repos/o/r/git/ref/tags/delta");
  });

  it("a 404 for the release builds", () => {
    const r = run(
      `if (a.join(" ").includes("git/ref/")) { ${REF("commit", A)} } else { ${NOT_FOUND} }`,
      ["--event", "schedule", "--head", A],
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("build=true\n");
  });

  type Asset = { id: number; name: string; state?: string };
  const asset = (id: number, name: string, state = "uploaded"): Asset => ({
    id,
    name,
    state,
  });
  const buildAssets = (
    sha: string,
    run: number,
    attempt: number,
    first: number,
  ): Asset[] =>
    build(sha, run, attempt).map((name, i) => asset(first + i, name));

  /** A stub for a delta tag at A whose release 7 lists `assets` (one array per page) and serves `versions` by asset id. */
  const release = (
    assets: Asset[][],
    versions: Record<number, string> = {},
    refType = "commit",
  ) =>
    `const s = a.join(" ");
if (s.includes("git/ref/")) { ${REF(refType, A)} }
else if (s.includes("git/tags/")) { out(JSON.stringify({ object: { type: "commit", sha: "${A}" } })); }
else if (s.includes("releases/tags/delta")) { out(JSON.stringify({ id: 7 })); }
else if (s.includes("releases/7/assets")) { out(${JSON.stringify(JSON.stringify(assets))}); }
else if (s.includes("releases/assets/")) {
  const v = ${JSON.stringify(versions)}[s.split("releases/assets/")[1].split(" ")[0]];
  if (v === undefined) fail("unexpected " + s);
  out(v);
}
else fail("unexpected " + s);`;
  const schedule = ["--event", "schedule", "--head", A];

  it("[RELEASE-006] gh gets only GH_REPO, GH_TOKEN, HOME and PATH", () => {
    const r = run(release([[]]), schedule, { HOME: tmpdir(), SECRET: "s" });
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.envs.length).toBeGreaterThan(0);
    expect(new Set(r.envs)).toEqual(new Set(["GH_REPO GH_TOKEN HOME PATH"]));
  });

  it("[RELEASE-006] gh also gets, when set, the proxy, CA, host and enterprise token variables gh reads, and nothing else", () => {
    const r = run(release([[]]), schedule, {
      HOME: tmpdir(),
      ...NETWORK_TEST_ENV,
    });
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.envs.length).toBeGreaterThan(0);
    expect(new Set(r.envs)).toEqual(
      new Set([
        ["GH_REPO", "GH_TOKEN", "HOME", "PATH", ...networkNames("gh")]
          .sort()
          .join(" "),
      ]),
    );
  });

  it("a release without the commit's build builds, after listing the release's assets", () => {
    const r = run(release([[asset(1, `version-${B}-1-1.json`)]]), schedule);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("build=true\n");
    expect(r.calls).toContain("repos/o/r/releases/7/assets");
    expect(r.calls).not.toContain("releases/assets/");
  });

  it("an empty asset list builds", () => {
    const r = run(release([[]]), schedule);
    expect(r.stdout).toBe("build=true\n");
    expect(r.calls).toContain("repos/o/r/releases/7/assets");
  });

  it("a build without its site builds", () => {
    const assets = buildAssets(A, 4, 1, 10).filter(
      (x) => !x.name.startsWith("site-"),
    );
    const r = run(release([assets], { 11: JSON.stringify(info()) }), schedule);
    expect(r.stdout).toBe("build=true\n");
  });

  it("a build without its version file builds", () => {
    const assets = buildAssets(A, 4, 1, 10).filter(
      (x) => !x.name.startsWith("version-"),
    );
    expect(run(release([assets]), schedule).stdout).toBe("build=true\n");
  });

  it("assets that are not uploaded do not count", () => {
    const assets = buildAssets(A, 4, 1, 10).map((x) =>
      x.name.startsWith("site-") ? { ...x, state: "starter" } : x,
    );
    const r = run(release([assets], { 11: JSON.stringify(info()) }), schedule);
    expect(r.stdout).toBe("build=true\n");
  });

  it("reads the version file of the current build, across pages", () => {
    const older = buildAssets(A, 9, 1, 10);
    const newer = buildAssets(A, 10, 1, 20);
    const r = run(
      release([older, newer], { 21: JSON.stringify(info()), 11: "{nope" }),
      schedule,
    );
    expect(r.stdout).toBe("build=false\n");
    expect(r.calls).toContain("releases/assets/21");
    expect(r.calls).not.toContain("releases/assets/11");
  });

  it("falls back to the older complete build when the newer one is incomplete", () => {
    const older = buildAssets(A, 9, 1, 10);
    const newer = buildAssets(A, 10, 1, 20).slice(0, 2);
    const r = run(
      release([[...older, ...newer]], {
        11: JSON.stringify(info()),
        21: "{nope",
      }),
      schedule,
    );
    expect(r.stdout).toBe("build=false\n");
    expect(r.calls).toContain("releases/assets/11");
  });

  it("a version file that does not parse builds", () => {
    const r = run(
      release([buildAssets(A, 4, 1, 10)], { 11: "{nope" }),
      schedule,
    );
    expect(r.stdout).toBe("build=true\n");
  });

  const current = (infoJson: string, refType = "commit") =>
    release([buildAssets(A, 4, 1, 54)], { 55: infoJson }, refType);

  it("a current delta does not build", () => {
    const r = run(current(JSON.stringify(info())), [
      "--event",
      "schedule",
      "--head",
      A,
    ]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("build=false\n");
    expect(r.calls).toContain("releases/assets/55");
  });

  it("peels an annotated tag to its commit", () => {
    const r = run(current(JSON.stringify(info()), "tag"), [
      "--event",
      "schedule",
      "--head",
      A,
    ]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("build=false\n");
    expect(r.calls).toContain("git/tags/");
  });

  it("a tag at another commit builds", () => {
    const r = run(current(JSON.stringify(info())), [
      "--event",
      "schedule",
      "--head",
      B,
    ]);
    expect(r.stdout).toBe("build=true\n");
  });

  it("unreadable version info builds", () => {
    const r = run(current("{nope"), ["--event", "schedule", "--head", A]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("build=true\n");
  });

  it("a 500 exits 1 with the gh error on stderr and nothing on stdout", () => {
    const r = run(`fail("gh: Server Error (HTTP 500)");`, [
      "--event",
      "schedule",
      "--head",
      A,
    ]);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      'delta: gh api "repos/o/r/git/ref/tags/delta" failed (exit 1): "gh: Server Error (HTTP 500)"\n',
    );
  });

  it("[RELEASE-009] prints the gh error escaped", () => {
    const r = run(`fail("gh: Server Error (HTTP 500)\\n::error::x");`, [
      "--event",
      "schedule",
      "--head",
      A,
    ]);
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      `delta: gh api "repos/o/r/git/ref/tags/delta" failed (exit 1): ${escapeForLog("gh: Server Error (HTTP 500)\n::error::x")}\n`,
    );
  });

  it("an authentication failure exits 1", () => {
    const r = run(`fail("gh: Bad credentials (HTTP 401)");`, [
      "--event",
      "schedule",
      "--head",
      A,
    ]);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
  });

  it("a 500 on a later call exits 1", () => {
    const r = run(
      `if (a.join(" ").includes("git/ref/")) { ${REF("commit", A)} } else fail("gh: Server Error (HTTP 502)");`,
      ["--event", "schedule", "--head", A],
    );
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
  });

  it.each([
    ["missing --event", ["--head", A]],
    ["missing --head", ["--event", "push"]],
    ["short --head", ["--event", "push", "--head", "abc"]],
    ["uppercase --head", ["--event", "push", "--head", "A".repeat(40)]],
    ["unknown event", ["--event", "pull_request", "--head", A]],
    ["a missing value", ["--event", "push", "--head"]],
    ["a flag as a value", ["--event", "--head", A]],
    ["an unknown flag", ["--event", "push", "--head", A, "--bogus", "x"]],
  ])("exits 1 on %s", (_n, args) => {
    const r = run(`fail("must not be called");`, args);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
  });
});
