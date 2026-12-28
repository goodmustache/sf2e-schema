// Tests for docs/specs/release.md: the structure of the workflows, the changelog and the documented pins.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  escapeForLog,
  escapeRegExp,
  replaceUntilStable,
} from "../scripts/cli.mjs";
import { changelogSection } from "../scripts/release.mjs";
import {
  BAD_SHAS,
  HASH_FILES,
  evaluate,
  inspectPreload,
  interpolate,
  loadWorkflow,
  removeTempDirs,
  root,
  runJob,
  shells,
  tempDir,
  TSCONFIGS,
  tsconfigHijack,
  type Job,
  type Need,
  type State,
  type Step,
  type Workflow,
} from "./helpers/workflow.js";
import { callArgs, lex, splitTop } from "../guard-git/source.mjs";
import {
  closing,
  expressionEnd,
  functionHead,
  resolve,
  type Binding,
} from "../guard-git/scope.mjs";
import { testEnv } from "./helpers/env.js";
import { cupParagraph } from "./helpers/legal.js";
import { parse } from "yaml";

const workflow = loadWorkflow("publish.yml");
const ci = loadWorkflow("ci.yml");
const jobs = workflow.jobs;
const PUBLISH = ["publish-delta", "publish-semver"];
const GUARD = "github.ref == 'refs/heads/main'";
const read = (path: string) => readFileSync(join(root, path), "utf8");
const version = (JSON.parse(read("package.json")) as { version: string })
  .version;

const SETUP_BUN = "oven-sh/setup-bun@v2";
const CACHE_WITH = {
  path: "~/.bun/install/cache",
  key: "bun-${{ runner.os }}-${{ hashFiles('bun.lock') }}",
};
/** The step that puts a `node` on PATH that fails, so nothing a job runs can fall back to Node. */
const NO_NODE = `stub=\${RUNNER_TEMP:?}/no-node
mkdir -p "$stub"
printf '#!/bin/sh\\necho "node is not used here" >&2\\nexit 1\\n' > "$stub/node"
chmod +x "$stub/node"
echo "$stub" >> "$GITHUB_PATH"
`;
const BUN = /\bbun\b/;
const allSteps = (wf: Workflow) =>
  Object.values(wf.jobs).flatMap((j) => j.steps);
const isNoNode = (s: Step) => s.name === "No node";

const needsOf = (job: Job) =>
  job.needs === undefined ? [] : [job.needs].flat();
const transitive = (name: string): string[] =>
  needsOf(jobs[name]).flatMap((n) => [n, ...transitive(n)]);
const uses = (job: Job, action: string) =>
  job.steps.filter((s) => s.uses?.startsWith(`${action}@`));
const stepIndex = (job: Job, text: string) => {
  const i = job.steps.findIndex((s) => s.run?.includes(text));
  expect(i, text).toBeGreaterThanOrEqual(0);
  return i;
};

const git = (dir: string, ...args: string[]) => {
  const r = spawnSync(
    "git",
    [
      "-c",
      "commit.gpgsign=false",
      "-c",
      "tag.gpgsign=false",
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      ...args,
    ],
    { cwd: dir, encoding: "utf8", env: testEnv() },
  );
  expect(r.stderr).toBe("");
  expect(r.status).toBe(0);
  return r.stdout.trim();
};
/** A repository with the real scripts and the guard-git modules they import. */
function scriptsRepo(): string {
  const dir = tempDir("repo-");
  cpSync(join(root, "scripts"), join(dir, "scripts"), { recursive: true });
  for (const f of ["forbidden.mjs", "log.mjs"]) {
    mkdirSync(join(dir, "guard-git"), { recursive: true });
    cpSync(join(root, "guard-git", f), join(dir, "guard-git", f));
  }
  git(dir, "init", "-q");
  return dir;
}

/** The `if` of the CI job that a push to main skips. */
const ON_PR = "github.event_name == 'pull_request'";

vi.setConfig({ testTimeout: 30_000 });
afterAll(removeTempDirs);

describe("YAML files other tools read [RELEASE-004]", () => {
  // GitHub and buf read YAML as 1.1, where U+0085, U+2028 and U+2029 are line breaks. Requiring printable ASCII rules those out, along with anything else a 1.1 parser could read differently.
  const workflows = readdirSync(join(root, ".github", "workflows")).map((f) =>
    join(".github", "workflows", f),
  );
  it.each([...workflows, "buf.yaml", "buf.gen.yaml", "buf.lock"])(
    "[RELEASE-004] %s is printable ASCII",
    (file) => {
      const lines = readFileSync(join(root, file), "utf8").split("\n");
      const bad = lines.flatMap((line, i) =>
        /[^\t\x20-\x7e]/.test(line)
          ? [`${i + 1}: ${JSON.stringify(line)}`]
          : [],
      );
      expect(bad).toEqual([]);
    },
  );
  it("[RELEASE-004] checks every workflow", () => {
    expect(workflows).toEqual(
      expect.arrayContaining([
        join(".github", "workflows", "ci.yml"),
        join(".github", "workflows", "codeql.yml"),
        join(".github", "workflows", "publish.yml"),
      ]),
    );
  });
});

describe("triggers [RELEASE-004]", () => {
  it("[RELEASE-004] runs on pushes to main, one schedule and manually per channel", () => {
    expect(Object.keys(workflow.on).sort()).toEqual([
      "push",
      "schedule",
      "workflow_dispatch",
    ]);
    expect(workflow.on["push"]).toEqual({ branches: ["main"] });
    const schedule = workflow.on["schedule"] as { cron: string }[];
    expect(schedule).toHaveLength(1);
    expect(schedule[0].cron).toMatch(/^([1-9]|[1-5]\d) \*\/6 \* \* \*$/);
    const { inputs } = workflow.on["workflow_dispatch"] as {
      inputs: Record<string, { type: string; options: string[] }>;
    };
    expect(Object.keys(inputs)).toEqual(["channel"]);
    expect(inputs["channel"]).toMatchObject({
      type: "choice",
      options: ["delta", "semver"],
    });
  });

  it("[RELEASE-004] plans delta unless a manual run chose semver", () => {
    expect(jobs["plan-delta"].if).toBe(
      `${GUARD} && inputs.channel != 'semver'`,
    );
    expect(jobs["build-delta"].if).toBe(
      `${GUARD} && needs.plan-delta.outputs.build == 'true'`,
    );
  });

  it("[RELEASE-002] plans semver only on a push or a manual semver run", () => {
    expect(jobs["plan-semver"].if).toBe(
      `${GUARD} && (github.event_name == 'push' || inputs.channel == 'semver')`,
    );
    expect(jobs["build-semver"].if).toBe(
      `${GUARD} && (needs.plan-semver.outputs.release == 'true' || needs.plan-semver.outputs.rebuild == 'true')`,
    );
  });

  it("[RELEASE-002] plans semver with the full history, and passes the commit before the push", () => {
    const job = jobs["plan-semver"];
    expect(uses(job, "actions/checkout")[0].with).toMatchObject({
      "fetch-depth": 0,
    });
    const plan = job.steps.find((s) => s.run?.includes("release.mjs plan"))!;
    expect(plan.env).toEqual({ BEFORE: "${{ github.event.before }}" });
    expect(job.outputs).toEqual(
      Object.fromEntries(
        ["release", "rebuild", "tag"].map((k) => [
          k,
          `\${{ steps.${plan.id}.outputs.${k} }}`,
        ]),
      ),
    );
  });

  it("[RELEASE-002] a rebuild checks out the tag", () => {
    expect(uses(jobs["build-semver"], "actions/checkout")[0].with!["ref"]).toBe(
      "${{ needs.plan-semver.outputs.rebuild == 'true' && format('refs/tags/{0}', needs.plan-semver.outputs.tag) || github.sha }}",
    );
  });
});

describe("publish order [RELEASE-004]", () => {
  it("[RELEASE-004] publish-delta uploads assets before it moves the tag, and prunes after", () => {
    const job = jobs["publish-delta"];
    const create = stepIndex(job, "release create delta");
    const upload = stepIndex(job, "release upload delta");
    const move = stepIndex(job, "git/refs/tags/delta");
    const prune = stepIndex(job, "releases/assets/");
    expect(Math.max(create, upload)).toBeLessThan(move);
    expect(move).toBeLessThan(prune);
  });

  it("[RELEASE-005] nothing replaces an uploaded asset", () => {
    expect(read(".github/workflows/publish.yml")).not.toContain("--clobber");
  });

  it("[RELEASE-004] only pruning and the first deploy attempt may fail without failing their job, in either workflow", () => {
    const tolerant = [workflow, ci].flatMap((wf) =>
      Object.entries(wf.jobs).flatMap(([name, job]) => {
        expect(job, name).not.toHaveProperty("continue-on-error");
        return job.steps
          .filter((s) => "continue-on-error" in s)
          .map((s) => [name, s.name, s["continue-on-error"]]);
      }),
    );
    expect(tolerant).toEqual([
      ["publish-delta", "Prune old assets", true],
      ["deploy", "Deploy", true],
    ]);
  });

  it.each([
    ["publish.yml", "build-delta"],
    ["publish.yml", "build-semver"],
    ["ci.yml", "check"],
    ["ci.yml", "test"],
  ])(
    "[RELEASE-007] no check or build step of %s %s can be skipped",
    (file, name) => {
      const job = loadWorkflow(file).jobs[name];
      const conditional = job.steps
        .filter((s) => s.run !== undefined && "if" in s)
        .map((s) => s.name ?? s.run);
      expect(conditional).toEqual([]);
    },
  );

  it("[RELEASE-003] generated notes are used only with a start tag", () => {
    const text = read(".github/workflows/publish.yml");
    const lines = text
      .split("\n")
      .filter((l) => l.includes("--generate-notes"));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines)
      expect(l).toMatch(/--generate-notes --notes-start-tag "\$PREVIOUS"/);
  });

  it("[RELEASE-003] publish.yml's CUP_NOTICE equals LEGAL.md's CUP paragraph", () => {
    expect(workflow.env?.["CUP_NOTICE"]).toBe(cupParagraph(root));
  });

  it("[RELEASE-003] the notes come from plan-semver in their own artifact", () => {
    const plan = uses(jobs["plan-semver"], "actions/upload-artifact");
    expect(plan.map((s) => s.with)).toEqual([
      expect.objectContaining({ name: "notes", path: "notes.md" }),
    ]);
    const names = uses(jobs["publish-semver"], "actions/download-artifact").map(
      (s) => String(s.with!["name"]),
    );
    expect(names.sort()).toEqual(["notes", "semver"]);
  });
});

/** `text` without its parenthesised groups, nested ones included. */
const withoutGroups = (text: string) =>
  replaceUntilStable(text, /\([^()]*\)/g, "");

describe("channel independence and permissions [RELEASE-007]", () => {
  it("[RELEASE-007] has exactly the planned jobs", () => {
    expect(Object.keys(jobs).sort()).toEqual(
      [
        "build-delta",
        "build-semver",
        "deploy",
        "plan-delta",
        "plan-semver",
        "publish-delta",
        "publish-semver",
      ].sort(),
    );
  });

  it.each(Object.keys(jobs))("[RELEASE-007] %s runs only on main", (name) => {
    const condition = jobs[name].if!;
    expect(condition === GUARD || condition.startsWith(`${GUARD} && `)).toBe(
      true,
    );
    // A top-level || would bypass the guard.
    expect(withoutGroups(jobs[name].if!)).not.toContain("||");
  });

  it("[RELEASE-007] strips nested parentheses before looking for a top-level ||", () => {
    expect(withoutGroups("a && (b || (c || d))")).toBe("a && ");
    expect(withoutGroups("a && (b || (c || d)) || e")).toContain("||");
  });

  it("[RELEASE-007] no delta job needs a semver job or the reverse", () => {
    for (const name of Object.keys(jobs).filter((n) => n !== "deploy")) {
      const other = name.endsWith("-delta") ? "-semver" : "-delta";
      expect(
        transitive(name).filter((n) => n.endsWith(other)),
        name,
      ).toEqual([]);
    }
    expect(transitive("publish-delta")).toEqual(["build-delta", "plan-delta"]);
    expect(new Set(transitive("publish-semver"))).toEqual(
      new Set(["plan-semver", "build-semver"]),
    );
  });

  it("[RELEASE-007] only the publish jobs can write contents", () => {
    expect(workflow.permissions).toEqual({});
    for (const [name, job] of Object.entries(jobs)) {
      const expected = PUBLISH.includes(name)
        ? { contents: "write" }
        : name === "deploy"
          ? { contents: "read", pages: "write", "id-token": "write" }
          : { contents: "read" };
      expect(job.permissions, name).toEqual(expected);
    }
  });

  it.each(PUBLISH)(
    "[RELEASE-007] %s doesn't check out the repository or run its dependencies",
    (name) => {
      const job = jobs[name];
      expect(uses(job, "actions/checkout")).toEqual([]);
      expect(JSON.stringify(job)).not.toContain("pnpm");
      for (const s of job.steps)
        expect(`${s.run ?? ""}\n${s.uses ?? ""}`).not.toMatch(BUN);
      expect(
        job.steps
          .filter((s) => s.uses)
          .every((s) => s.uses!.startsWith("actions/download-artifact@")),
      ).toBe(true);
      expect(job.env).toMatchObject({
        GH_REPO: "${{ github.repository }}",
        GH_TOKEN: "${{ github.token }}",
      });
    },
  );

  it.each(PUBLISH)(
    "[RELEASE-007] %s queues every pending run in its own concurrency group",
    (name) => {
      expect(jobs[name].concurrency).toEqual({
        group: name.replace("publish-", ""),
        queue: "max",
      });
    },
  );

  it.each(Object.entries(jobs))(
    "[RELEASE-007] checkouts don't keep credentials (%j)",
    (name, job) => {
      for (const s of uses(job, "actions/checkout"))
        expect(s.with, name).toMatchObject({ "persist-credentials": false });
    },
  );

  it.each(["publish.yml", "ci.yml"])(
    "[RELEASE-007] %s run blocks use bash and take values only from the environment",
    (file) => {
      const wf = loadWorkflow(file);
      expect(wf.defaults).toEqual({ run: { shell: "bash" } });
      const steps: Step[] = Object.values(wf.jobs).flatMap((j) => j.steps);
      for (const s of steps) {
        expect(s.shell).toBeUndefined();
        expect(s.run ?? "").not.toContain("${{");
      }
    },
  );

  it("[RELEASE-007] deploy runs when either publish job succeeds, and on every scheduled run", () => {
    const job = jobs["deploy"];
    expect(needsOf(job).sort()).toEqual(PUBLISH);
    expect(job.if).toBe(
      `${GUARD} && !cancelled() && (needs.publish-delta.result == 'success' || needs.publish-semver.result == 'success' || github.event_name == 'schedule')`,
    );
    expect(job.concurrency).toEqual({
      group: "pages",
      "cancel-in-progress": false,
    });
  });

  it("[RELEASE-005] deploy assembles the site without installing dependencies", () => {
    const job = jobs["deploy"];
    expect(job.steps.flatMap((s) => s.run ?? [])).toEqual([
      NO_NODE,
      "bun scripts/pages.mjs --out _site",
      "sleep 30",
    ]);
    expect(JSON.stringify(job)).not.toContain("pnpm");
    for (const s of job.steps)
      expect(s.run ?? "").not.toMatch(/\bbun (install|add)\b/);
    expect(uses(job, "actions/cache")).toEqual([]);
    expect(job.environment).toEqual({
      name: "github-pages",
      url: "${{ steps.redeploy.outputs.page_url || steps.deploy.outputs.page_url }}",
    });
    expect(
      job.steps
        .filter((s) => s.id === "deploy" || s.id === "redeploy")
        .map((s) => s.uses),
    ).toEqual(["actions/deploy-pages@v5", "actions/deploy-pages@v5"]);
    expect(uses(job, "actions/upload-pages-artifact")[0].with).toMatchObject({
      path: "_site",
    });
  });

  it("[RELEASE-007] deploy retries a failed deploy once, after a wait, within the job's timeout", () => {
    // Kills dropping the retry, retrying a deploy that passed, retrying without the wait, or a job timeout too short
    // for two attempts. deploy-pages times an attempt out after 10 minutes (its default, so no step sets it), counted
    // from the deployment's creation and checked after a status poll. A wait between polls can reach the 30 s poll cap plus the 16.4 s error backoff,
    // with +-20% jitter.
    const job = jobs["deploy"];
    const upload = job.steps.findIndex(
      (s) => s.uses?.startsWith("actions/upload-pages-artifact@") === true,
    );
    const tail = job.steps.slice(upload + 1);
    const failed = "steps.deploy.outcome == 'failure'";
    expect(
      tail.map((s) => [
        s.name,
        s.id,
        s.uses ?? s.run,
        s.if,
        s["continue-on-error"],
      ]),
    ).toEqual([
      ["Deploy", "deploy", "actions/deploy-pages@v5", undefined, true],
      ["Wait before retrying", undefined, "sleep 30", failed, undefined],
      [
        "Retry the deploy",
        "redeploy",
        "actions/deploy-pages@v5",
        failed,
        undefined,
      ],
    ]);
    for (const s of uses(job, "actions/deploy-pages"))
      expect(s.with).not.toHaveProperty("timeout");
    const attempt = 10 + ((30 + 16.383) * 1.2) / 60;
    const setup = 1;
    const wait = 0.5;
    expect(setup + 2 * attempt + wait).toBeLessThanOrEqual(
      job["timeout-minutes"]!,
    );
  });
});

describe("the publish workflow", () => {
  it("[RELEASE-007] has no concurrency group of its own", () => {
    expect(workflow).not.toHaveProperty("concurrency");
  });

  it.each(Object.keys(jobs))("[RELEASE-007] %s has a timeout", (name) => {
    expect(jobs[name]["timeout-minutes"]).toBe(
      name === "deploy" ? 25 : name.startsWith("build-") ? 15 : 10,
    );
  });

  const runSteps = Object.entries(jobs).flatMap(([job, j]) =>
    j.steps
      .filter((s) => s.run !== undefined)
      .map((s): [string, string] => [`${job}: ${s.name}`, s.run!]),
  );
  const code = (run: string) =>
    run
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n");
  /** A direct call of gh or jq: the word, quoted or not, after a start of command, a substitution or a pipe. */
  const DIRECT = /(^|[\s;&|(!$`"'{])["']?(gh|jq)["']?(?=[\s;|&)`]|$)/m;

  it.each([
    ["gh api x", true],
    ["`gh api x`", true],
    ['"gh" api x', true],
    ["'jq' .", true],
    ["x=$(gh api x)", true],
    ["x | jq .", true],
    ["a && jq", true],
    ["run_gh '' api x", false],
    ["run_jq -r .id", false],
    ['run_jq -r "$escape_jq"', false],
    ["run_jq -r \"$id_jq\"' .id | id'", false],
    ["gh pr list --jq .x", true],
    ["run_gh '' pr list --jq .x", false],
  ])(
    "[RELEASE-009] the direct-call check reads %j as a direct call: %s",
    (line, direct) => {
      expect(DIRECT.test(code(line))).toBe(direct);
    },
  );

  it("[RELEASE-009] the direct-call check skips comments", () => {
    expect(DIRECT.test(code("# gh api x\nrun_gh '' api x"))).toBe(false);
  });

  it.each(runSteps)(
    "[RELEASE-009] %s calls gh and jq only through run_gh and run_jq",
    (_name, run) => {
      expect(code(run)).not.toMatch(DIRECT);
      expect(run).not.toMatch(/\b(relay|run_gh|run_jq)\(\)/);
      expect(run).not.toMatch(/\b(escape_jq|id_jq)=/);
      if (/\b(run_gh|run_jq|relay|escape_jq|id_jq)\b/.test(run))
        expect(run).toMatch(/^set -euo pipefail\neval "\$GH_HELPERS"$/m);
    },
  );

  it("[RELEASE-009] defines the helpers once, in the workflow's env", () => {
    const helpers = workflow.env?.["GH_HELPERS"] ?? "";
    for (const f of ["relay", "run_gh", "run_jq"])
      expect(helpers).toMatch(new RegExp(`^${escapeRegExp(f)}\\(\\) `, "m"));
    for (const v of ["escape_jq", "id_jq"])
      expect(helpers).toMatch(new RegExp(`^${escapeRegExp(v)}='`, "m"));
    for (const j of Object.values(jobs))
      expect(j.env ?? {}).not.toHaveProperty("GH_HELPERS");
  });

  /** Runs `script` under `bash` with the workflow's helpers loaded. */
  const helpers = (
    bash: string,
    script: string,
    args: string[],
    vars: Record<string, string> = {},
  ) =>
    spawnSync(
      bash,
      [
        "--noprofile",
        "--norc",
        "-eo",
        "pipefail",
        "-c",
        `eval "$GH_HELPERS"; ${script}`,
        "bash",
        ...args,
      ],
      {
        encoding: "utf8",
        env: testEnv({ GH_HELPERS: workflow.env?.["GH_HELPERS"], ...vars }),
        maxBuffer: 64 * 1024 * 1024,
      },
    );

  it.each(shells)(
    "[RELEASE-009] escape_jq in %s writes what escapeForLog writes",
    (bash) => {
      const inputs = [
        ...Array.from(
          { length: 0x7f },
          (_, i) => `a${String.fromCharCode(i + 1)}b`,
        ),
        "##[error]x",
        "::error::x\n::warning::y",
        "a\u2028b\u2029c",
        "\u00e9\u{1f600}",
        "",
      ];
      const r = helpers(
        bash,
        `jq -rn --args "\\$ARGS.positional[] | $escape_jq" "$@"`,
        inputs,
      );
      expect(r.stderr).toBe("");
      expect(r.stdout.split("\n").slice(0, -1)).toEqual(
        inputs.map(escapeForLog),
      );
    },
  );

  it.each(shells)(
    "[RELEASE-009] relay in %s ends the step with the tool's stderr escaped, a NUL included",
    (bash) => {
      const temp = tempDir("relay-");
      const content = "a\u0000b\n::error::x##[error]y\u2028";
      writeFileSync(join(temp, "stderr"), content);
      const r = helpers(bash, "relay gh; echo after", [], {
        RUNNER_TEMP: temp,
      });
      expect(r.status).toBe(1);
      expect(r.stdout).toBe("");
      expect(r.stderr).toBe(`::error::gh failed: ${escapeForLog(content)}\n`);
    },
  );

  it.each(shells)(
    "[RELEASE-009] relay in %s drops the report's trailing line breaks only",
    (bash) => {
      const temp = tempDir("relay-");
      writeFileSync(join(temp, "stderr"), "a\n\n\nb\n\n");
      const r = helpers(bash, "relay gh", [], { RUNNER_TEMP: temp });
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(
        `::error::gh failed: ${escapeForLog("a\n\n\nb")}\n`,
      );
    },
  );

  it.each(shells)(
    "[RELEASE-009] relay in %s relays a report of more than 2 MB whole",
    (bash) => {
      const temp = tempDir("relay-");
      const content = `${"x".repeat(3 * 1024 * 1024)}#end`;
      writeFileSync(join(temp, "stderr"), content);
      const r = helpers(bash, "relay jq", [], { RUNNER_TEMP: temp });
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(`::error::jq failed: ${escapeForLog(content)}\n`);
    },
  );
});

describe("builds", () => {
  it.each(["build-delta", "build-semver"])(
    "[RELEASE-004] %s checks and builds within a time limit",
    (name) => {
      const job = jobs[name];
      expect(job["timeout-minutes"]).toBe(15);
      expect(uses(job, "bufbuild/buf-action")[0].with).toEqual({
        version: "1.76.0",
        setup_only: true,
      });
      expect(job.steps.map((s) => s.uses ?? s.run)).toEqual([
        expect.stringMatching(/^actions\/checkout@/),
        SETUP_BUN,
        NO_NODE,
        "bun run guard",
        "bufbuild/buf-action@v1",
        expect.stringMatching(/^actions\/cache@/),
        "bun install --frozen-lockfile",
        "bun run typecheck",
        "bun run test",
        expect.stringMatching(/scripts\/build-site\.mjs[^]*git archive/),
        expect.stringMatching(/^actions\/upload-artifact@/),
      ]);
      expect(job.steps.find((s) => s.run === "bun run test")!.env).toEqual({
        SKIP_BUF_GENERATE: "1",
      });
      expect(
        job.steps.find((s) => s.run?.includes("scripts/build-site.mjs"))!.run,
      ).toContain("bun scripts/build-site.mjs");
    },
  );

  it.each([
    [
      "build-delta",
      "delta",
      ["site.tar.gz", "version.json", "sf2e-schema.tar.gz"],
      "SHA",
    ],
    [
      "build-semver",
      "semver",
      ["site.tar.gz", "version.json", "sf2e-schema-v1.2.3.tar.gz"],
      "v1.2.3",
    ],
  ])(
    "[RELEASE-005] %s produces the %s assets",
    (name, channel, assets, label) => {
      const dir = scriptsRepo();
      for (const p of [
        "proto/a.proto",
        "gen/jsonschema/a.json",
        "gen/ts/a.js",
      ]) {
        mkdirSync(join(dir, p, ".."), { recursive: true });
        writeFileSync(join(dir, p), "{}");
      }
      for (const p of ["buf.yaml", "buf.lock", "LICENSE", "NOTICE", "LEGAL.md"])
        writeFileSync(join(dir, p), p);
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ version: "1.2.3" }),
      );
      git(dir, "add", ".");
      git(dir, "commit", "-q", "-m", "a");
      git(dir, "commit", "-q", "--allow-empty", "-m", "b");
      const sha = git(dir, "rev-parse", "HEAD");
      // A rebuild's checkout isn't at the run's commit.
      const runSha = git(dir, "rev-parse", "HEAD~1");

      const job = jobs[name];
      for (const s of job.steps.filter(
        (x) => x.run && /build-site|git archive/.test(x.run),
      )) {
        const script = join(tempDir("script-"), "step.sh");
        writeFileSync(script, s.run!);
        const env = testEnv({
          HOME: dir,
          GITHUB_SHA: runSha,
          GITHUB_REPOSITORY: "o/r",
          TAG: "v1.2.3",
        });
        const r = spawnSync(
          shells[0],
          ["--noprofile", "--norc", "-eo", "pipefail", script],
          { cwd: dir, encoding: "utf8", env },
        );
        expect(r.stderr).toBe("");
        expect(r.status).toBe(0);
      }
      const uploaded = uses(job, "actions/upload-artifact")[0].with!;
      expect(uploaded).toMatchObject({
        name: channel,
        "if-no-files-found": "error",
      });
      const out = join(dir, String(uploaded["path"]));
      expect(readdirSync(out).sort()).toEqual([...assets].sort());
      const list = (a: string) =>
        spawnSync("tar", ["-tzf", join(out, a)], {
          encoding: "utf8",
          env: testEnv(),
        })
          .stdout.split("\n")
          .filter((l) => l && !l.endsWith("/"))
          .sort();
      expect(list(assets[0])).toEqual([
        "./index.html",
        "./v1/a.json",
        "./version.json",
      ]);
      const prefix = `sf2e-schema-${label.replace("SHA", sha)}`;
      expect(list(assets[2])).toEqual(
        [
          "LEGAL.md",
          "LICENSE",
          "NOTICE",
          "buf.lock",
          "buf.yaml",
          "gen/jsonschema/a.json",
          "proto/a.proto",
        ].map((f) => `${prefix}/${f}`),
      );
      expect(JSON.parse(readFileSync(join(out, assets[1]), "utf8"))).toEqual({
        channel,
        version: "1.2.3",
        commit: sha,
        upstreams: {},
      });
    },
  );
});

describe("the remote generator's limit [RELEASE-007]", () => {
  it("[RELEASE-007] the tests of both builds skip buf generate, and nothing else does", () => {
    const steps = Object.entries(jobs).flatMap(([name, job]) =>
      job.steps
        .filter((s) => s.env && "SKIP_BUF_GENERATE" in s.env)
        .map((s) => [name, s.run, s.env] as const),
    );
    const env = { SKIP_BUF_GENERATE: "1" };
    expect(steps).toEqual([
      ["build-delta", "bun run test", env],
      ["build-semver", "bun run test", env],
    ]);
    expect(
      read(".github/workflows/publish.yml").match(/SKIP_BUF_GENERATE/g),
    ).toHaveLength(2);
  });

  it("[RELEASE-007] CI runs buf generate", () => {
    expect(read(".github/workflows/ci.yml")).not.toContain("SKIP_BUF_GENERATE");
  });
});

describe("wiring", () => {
  type Trigger = {
    event: string;
    channel?: string;
    work: string;
    sha: string;
    before?: string;
    state?: Partial<State>;
  };
  type Ran = {
    results: Record<string, string>;
    outputs: Record<string, Record<string, string>>;
    uploads: Record<string, string[]>;
    failed: string[];
    output: string;
  };

  /** Runs the workflow as Actions would. The plan jobs' steps really run; every other job that isn't skipped succeeds. */
  async function runWorkflow(t: Trigger): Promise<Ran> {
    const ran: Ran = {
      results: {},
      outputs: {},
      uploads: {},
      failed: [],
      output: "",
    };
    const github = {
      ref: "refs/heads/main",
      event_name: t.event,
      sha: t.sha,
      event: { before: t.before ?? "" },
      repository: "o/r",
      run_attempt: "1",
      token: "t",
    };
    const order = Object.keys(jobs);
    for (const name of order) {
      const job = jobs[name];
      for (const n of needsOf(job))
        expect(order.indexOf(n), `${name} comes after ${n}`).toBeLessThan(
          order.indexOf(name),
        );
      const needs = Object.fromEntries(
        needsOf(job).map((n): [string, Need] => [
          n,
          { result: ran.results[n], outputs: ran.outputs[n] },
        ]),
      );
      const context = {
        github,
        inputs: t.channel === undefined ? {} : { channel: t.channel },
        needs,
        steps: {},
      };
      const implicit =
        /\b(success|failure|always|cancelled)\(/.test(job.if!) ||
        Object.values(needs).every((n) => n.result === "success");
      ran.outputs[name] = {};
      if (!(implicit && evaluate(job.if!, context))) {
        ran.results[name] = "skipped";
        continue;
      }
      ran.results[name] = "success";
      if (name.startsWith("plan-")) {
        const r = await runJob({
          job: name,
          shell: shells[0],
          work: t.work,
          sha: t.sha,
          event: t.event,
          before: t.before ?? "",
          state: t.state ?? {},
        });
        ran.output += r.output;
        ran.outputs[name] = r.outputs;
        Object.assign(ran.uploads, r.uploads);
        if (!r.ok) {
          ran.failed.push(name);
          ran.results[name] = "failure";
        }
      } else {
        for (const v of [
          job.env,
          ...job.steps.flatMap((s) => [s.env, s.with]),
        ].flatMap((x) => Object.values(x ?? {}))) {
          if (!String(v).includes("steps.")) interpolate(v, context);
        }
      }
    }
    return ran;
  }

  /** A repository with a commit per version. A version in `tags` gets its tag. */
  function versionsRepo(versions: string[], tags: string[]) {
    const work = scriptsRepo();
    const shas = versions.map((v, i) => {
      writeFileSync(join(work, "package.json"), JSON.stringify({ version: v }));
      writeFileSync(
        join(work, "CHANGELOG.md"),
        [...new Set(versions.slice(0, i + 1))]
          .reverse()
          .map((x) => `## ${x}\n\nNotes ${x}.\n`)
          .join("\n"),
      );
      git(work, "add", ".");
      git(work, "commit", "-q", "--allow-empty", "-m", `${v} ${i}`);
      if (tags.includes(v)) git(work, "tag", "-f", `v${v}`);
      return git(work, "rev-parse", "HEAD");
    });
    return { work, sha: shas.at(-1)!, before: shas.at(-2) ?? "0".repeat(40) };
  }
  const ran = (r: Ran) =>
    Object.keys(r.results).filter((n) => r.results[n] === "success");
  const DELTA = ["plan-delta", "build-delta", "publish-delta"];
  const SEMVER = ["plan-semver", "build-semver", "publish-semver"];

  it("[RELEASE-002] a push that keeps the version publishes delta only", async () => {
    const r = await runWorkflow({
      event: "push",
      ...versionsRepo(["0.1.0", "0.1.0"], ["0.1.0"]),
    });
    expect(r.failed).toEqual([]);
    expect(r.outputs["plan-delta"]).toEqual({ build: "true" });
    expect(r.outputs["plan-semver"]).toEqual({
      release: "false",
      rebuild: "false",
      tag: "",
    });
    expect(r.uploads).toEqual({});
    expect(ran(r)).toEqual([...DELTA, "plan-semver", "deploy"]);
  });

  it("[RELEASE-002] a push that changes the version publishes both channels", async () => {
    const repo = versionsRepo(["0.1.0", "0.2.0"], ["0.1.0"]);
    const r = await runWorkflow({ event: "push", ...repo });
    expect(r.failed).toEqual([]);
    expect(r.outputs["plan-semver"]).toEqual({
      release: "true",
      rebuild: "false",
      tag: "v0.2.0",
    });
    expect(r.uploads).toEqual({ notes: ["notes.md"] });
    expect(readFileSync(join(repo.work, "notes.md"), "utf8")).toBe(
      "Notes 0.2.0.",
    );
    expect(ran(r)).toEqual([...DELTA, ...SEMVER, "deploy"]);
    const checkout = uses(jobs["build-semver"], "actions/checkout")[0].with![
      "ref"
    ];
    expect(
      interpolate(checkout, {
        github: { sha: repo.sha },
        needs: { "plan-semver": { outputs: r.outputs["plan-semver"] } },
      }),
    ).toBe(repo.sha);
  });

  it("[RELEASE-002] a manual semver run of a tagged version rebuilds the tag", async () => {
    const repo = versionsRepo(["0.1.0", "0.2.0", "0.2.0"], ["0.1.0"]);
    git(repo.work, "tag", "v0.2.0", "HEAD~1");
    const r = await runWorkflow({
      event: "workflow_dispatch",
      channel: "semver",
      ...repo,
    });
    expect(r.failed).toEqual([]);
    expect(r.outputs["plan-semver"]).toEqual({
      release: "false",
      rebuild: "true",
      tag: "v0.2.0",
    });
    expect(r.uploads).toEqual({ notes: ["notes.md"] });
    expect(ran(r)).toEqual([...SEMVER, "deploy"]);
    const checkout = uses(jobs["build-semver"], "actions/checkout")[0].with![
      "ref"
    ];
    expect(
      interpolate(checkout, {
        github: { sha: repo.sha },
        needs: { "plan-semver": { outputs: r.outputs["plan-semver"] } },
      }),
    ).toBe("refs/tags/v0.2.0");
  });

  it("[RELEASE-002] a manual semver run of an untagged version releases it", async () => {
    const r = await runWorkflow({
      event: "workflow_dispatch",
      channel: "semver",
      ...versionsRepo(["0.1.0", "0.2.0"], ["0.1.0"]),
    });
    expect(r.outputs["plan-semver"]).toEqual({
      release: "true",
      rebuild: "false",
      tag: "v0.2.0",
    });
    expect(ran(r)).toEqual([...SEMVER, "deploy"]);
  });

  it("[RELEASE-004] a manual delta run publishes delta only", async () => {
    const r = await runWorkflow({
      event: "workflow_dispatch",
      channel: "delta",
      ...versionsRepo(["0.1.0"], []),
    });
    expect(r.outputs["plan-delta"]).toEqual({ build: "true" });
    expect(ran(r)).toEqual([...DELTA, "deploy"]);
  });

  it.each([true, false])(
    "[RELEASE-004] a scheduled run deploys, and publishes delta unless it is complete (complete: %s)",
    async (complete) => {
      const repo = versionsRepo(["0.1.0"], []);
      const info = JSON.stringify({
        channel: "delta",
        version: "0.1.0",
        commit: repo.sha,
        upstreams: {},
      });
      const assets = [
        `site-${repo.sha}-9-1.tar.gz`,
        `version-${repo.sha}-9-1.json`,
        `sf2e-schema-${repo.sha}-9-1.tar.gz`,
      ]
        .slice(complete ? 0 : 1)
        .map((name, i) => ({
          id: 50 + i,
          name,
          state: "uploaded",
          text: info,
        }));
      const state: Partial<State> = {
        refs: { "tags/delta": { type: "commit", sha: repo.sha } },
        releases: [
          { id: 1, tag_name: "delta", draft: false, prerelease: true, assets },
        ],
      };
      const r = await runWorkflow({ event: "schedule", ...repo, state });
      expect(r.output).toBe("");
      expect(r.outputs["plan-delta"]).toEqual({ build: String(!complete) });
      expect(ran(r)).toEqual([
        ...(complete ? ["plan-delta"] : DELTA),
        "deploy",
      ]);
    },
  );

  it("[RELEASE-007] a failed semver plan doesn't stop delta", async () => {
    const repo = versionsRepo(["0.2.0", "0.1.0"], ["0.2.0"]);
    const r = await runWorkflow({ event: "push", ...repo });
    expect(r.failed).toEqual(["plan-semver"]);
    expect(ran(r)).toEqual([...DELTA, "deploy"]);
  });

  it.each(Object.keys(jobs))(
    "[RELEASE-007] %s refers only to outputs that exist",
    (name) => {
      const job = jobs[name];
      const check = (text: unknown, steps: Step[]) => {
        for (const [, job_, output] of JSON.stringify(text ?? "").matchAll(
          /\bneeds\.([\w-]+)\.(?:result|outputs\.([\w-]+))/g,
        )) {
          expect(needsOf(job)).toContain(job_);
          if (output !== undefined)
            expect(Object.keys(jobs[job_].outputs ?? {})).toContain(output);
        }
        for (const [, id, output] of JSON.stringify(text ?? "").matchAll(
          /\bsteps\.([\w-]+)\.outputs\.([\w-]+)/g,
        )) {
          const step = steps.find((s) => s.id === id);
          expect(step, `${id} in ${JSON.stringify(text)}`).toBeDefined();
          if (step!.uses)
            expect([step!.uses, output]).toEqual([
              "actions/deploy-pages@v5",
              "page_url",
            ]);
          else if (!step!.run!.includes(".mjs plan"))
            expect(step!.run).toContain(`echo "${output}=`);
        }
      };
      check([job.if, job.env], []);
      check([job.outputs, job.environment], job.steps);
      job.steps.forEach((s, i) =>
        check([s.if, s.with, s.env], job.steps.slice(0, i)),
      );
    },
  );

  it("[RELEASE-007] every downloaded artifact is uploaded by a needed job", () => {
    const downloads = Object.entries(jobs).flatMap(([name, job]) =>
      uses(job, "actions/download-artifact").map(
        (s) => [name, s.with!["name"]] as const,
      ),
    );
    expect(downloads).toEqual([
      ["publish-delta", "delta"],
      ["publish-semver", "semver"],
      ["publish-semver", "notes"],
    ]);
    for (const [name, artifact] of downloads) {
      const uploaded = needsOf(jobs[name]).flatMap((n) =>
        uses(jobs[n], "actions/upload-artifact").map((s) => s.with!["name"]),
      );
      expect(uploaded, name).toContain(artifact);
    }
  });

  it("[RELEASE-007] a re-run can upload its artifacts again", () => {
    const uploads = Object.values(jobs).flatMap((job) =>
      uses(job, "actions/upload-artifact"),
    );
    expect(uploads).toHaveLength(3);
    for (const s of uploads)
      expect(s.with).toMatchObject({
        overwrite: true,
        "if-no-files-found": "error",
      });
  });

  it("[RELEASE-005] deploy publishes the artifact it uploaded, which no other attempt shares", () => {
    const job = jobs["deploy"];
    const uploaded = uses(job, "actions/upload-pages-artifact").map(
      (s) => s.with!["name"],
    );
    expect(uploaded).toEqual(["github-pages-${{ github.run_attempt }}"]);
    expect(
      uses(job, "actions/deploy-pages").map((s) => s.with!["artifact_name"]),
    ).toEqual([...uploaded, ...uploaded]);
  });
});

const WORKFLOWS: [string, Workflow][] = [
  ["publish.yml", workflow],
  ["ci.yml", ci],
];

describe("Bun crash reports [RELEASE-007]", () => {
  it.each(WORKFLOWS)(
    "[RELEASE-007] %s sets DO_NOT_TRACK=1 at workflow level and no job overrides it",
    (_file, wf) => {
      expect(wf.env?.["DO_NOT_TRACK"]).toBe("1");
      for (const job of Object.values(wf.jobs)) {
        expect(job.env?.["DO_NOT_TRACK"], "job env").toBeUndefined();
        for (const step of job.steps) {
          expect(step.env?.["DO_NOT_TRACK"], "step env").toBeUndefined();
          expect(step.run ?? "", "run block").not.toMatch(
            /DO_NOT_TRACK|\benv\s+(-\S*i|--ignore-environment|-(\s|$))/,
          );
        }
      }
    },
  );
});

describe.each(shells)("run blocks under %s", (shell) => {
  const blocks = WORKFLOWS.flatMap(([file, wf]) =>
    Object.entries(wf.jobs).flatMap(([name, job]) =>
      job.steps.flatMap((s, i) =>
        s.run
          ? [[`${file} ${name}: ${s.name ?? s.id ?? i}`, s.run] as const]
          : [],
      ),
    ),
  );
  it.each(blocks)("[RELEASE-007] %s is valid bash", (_name, run) => {
    const r = spawnSync(shell, ["-n"], {
      input: run,
      encoding: "utf8",
      env: testEnv(),
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
});

describe("pinned actions and replaced workflows", () => {
  it.each(WORKFLOWS)(
    "[RELEASE-007] %s uses the agreed action versions",
    (_file, wf) => {
      const allowed = new Set([
        "actions/checkout@v7",
        SETUP_BUN,
        "actions/cache@v6",
        "bufbuild/buf-action@v1",
        "actions/upload-artifact@v7",
        "actions/download-artifact@v8",
        "actions/configure-pages@v6",
        "actions/upload-pages-artifact@v5",
        "actions/deploy-pages@v5",
      ]);
      const steps = Object.values(wf.jobs).flatMap((j) => j.steps);
      for (const s of steps) if (s.uses) expect(allowed).toContain(s.uses);
    },
  );

  it.each(WORKFLOWS)(
    "[RELEASE-007] %s: no job uses Node or pnpm",
    (_file, wf) => {
      for (const s of allSteps(wf)) {
        expect(s.uses ?? "").not.toMatch(
          /^(actions\/setup-node|pnpm\/action-setup)@/,
        );
        if (!isNoNode(s)) expect(s.run ?? "").not.toMatch(/\b(pnpm|node)\b/);
      }
    },
  );

  it.each(WORKFLOWS)(
    "[RELEASE-007] %s: every job that runs Bun sets up the pinned Bun, then the No node step",
    (_file, wf) => {
      const pin = (
        JSON.parse(read("package.json")) as { packageManager: string }
      ).packageManager.slice(4);
      const bunJobs = Object.entries(wf.jobs).filter(([, j]) =>
        j.steps.some((s) => BUN.test(s.run ?? "")),
      );
      expect(bunJobs.length).toBeGreaterThan(0);
      for (const [name, job] of bunJobs) {
        const i = job.steps.findIndex((s) =>
          s.uses?.startsWith("actions/checkout@"),
        );
        expect(i, name).toBeGreaterThanOrEqual(0);
        expect(job.steps[i + 1].uses, name).toBe(SETUP_BUN);
        expect(job.steps[i + 1].with, name).toEqual({ "bun-version": "1.5.0" });
        expect(job.steps[i + 1].with!["bun-version"], name).toBe(pin);
        expect(job.steps[i + 2].name, name).toBe("No node");
        expect(job.steps[i + 2].run, name).toBe(NO_NODE);
        expect(
          job.steps.filter((s) => s.uses?.startsWith("oven-sh/setup-bun@")),
          name,
        ).toEqual([job.steps[i + 1]]);
      }
    },
  );

  it("[RELEASE-007] runJob puts the directories steps add to GITHUB_PATH first on PATH", async () => {
    const noNode = jobs["plan-delta"].steps.find(isNoNode)!;
    const r = await runJob({
      job: "plan-delta",
      shell: shells[0],
      steps: [noNode, { name: "Run node", run: "node -v" }],
    });
    expect(r.ok).toBe(false);
    expect(r.failed).toBe("Run node");
    expect(r.output).toBe("node is not used here\n");
  });

  it("[RELEASE-007] the No node step makes node fail", () => {
    const temp = tempDir("no-node-");
    const githubPath = join(temp, "path");
    writeFileSync(githubPath, "");
    const env = testEnv({ RUNNER_TEMP: temp, GITHUB_PATH: githubPath });
    const setup = spawnSync(
      shells[0],
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", NO_NODE],
      { encoding: "utf8", env },
    );
    expect(setup).toMatchObject({ status: 0, stderr: "" });
    const dirs = readFileSync(githubPath, "utf8").trim().split("\n");
    const r = spawnSync(shells[0], ["--noprofile", "--norc", "-c", "node -v"], {
      encoding: "utf8",
      env: testEnv({ PATH: `${dirs.join(":")}:${process.env["PATH"]}` }),
    });
    expect(r).toMatchObject({ status: 1, stderr: "node is not used here\n" });
  });

  it.each(WORKFLOWS)(
    "[RELEASE-007] %s: every cache step restores Bun's install cache, keyed on bun.lock",
    (_file, wf) => {
      const caches = allSteps(wf).filter((s) =>
        s.uses?.startsWith("actions/cache@"),
      );
      expect(caches.length).toBeGreaterThan(0);
      for (const s of caches) expect(s.with).toEqual(CACHE_WITH);
    },
  );

  it("[RELEASE-007] the harness evaluates the cache key", () => {
    expect(interpolate(CACHE_WITH.key, {})).toBe(`bun-Linux-${HASH_FILES}`);
    expect(interpolate(CACHE_WITH.key, { runner: { os: "macOS" } })).toBe(
      `bun-macOS-${HASH_FILES}`,
    );
  });

  // These pin the harness, not a requirement.
  it.each([
    ["secrets.TOKEN", {}, 'the harness has no "secrets" context'],
    ["env.X", { github: {} }, 'the harness has no "env" context'],
    [
      "github.run_id",
      { github: { sha: "s" } },
      '"github.run_id" isn\'t set in the harness',
    ],
    [
      "runner.arch",
      { runner: { os: "Linux" } },
      '"runner.arch" isn\'t set in the harness',
    ],
  ])(
    "the harness rejects %s, which it doesn't model",
    (expr, context, message) => {
      // Kills evaluating an unknown context or property to "", which hides a typo or a value the job needs.
      expect(() => evaluate(expr, context)).toThrow(new Error(message));
    },
  );

  it("the harness reads an unset variable, input or event field as empty, as Actions does", () => {
    expect(evaluate("vars.X", { vars: {} })).toBe("");
    expect(
      evaluate("github.event.pull_request.base.sha", {
        github: { event: { before: "b" } },
      }),
    ).toBe("");
    expect(evaluate("inputs.channel != 'semver'", { inputs: {} })).toBe(true);
  });

  // A workflow can publish only through a token that may write. A scope left out of a `permissions` map is
  // `none`; a job without `permissions`, under a workflow without them, gets the repository's default token, which may
  // write, so that is a grant too.
  const grants = (wf: {
    permissions?: unknown;
    jobs?: Record<string, { permissions?: unknown }>;
  }) => {
    const writes = (where: string, p: unknown) =>
      p === undefined
        ? []
        : typeof p === "object" && p !== null
          ? Object.entries(p)
              .filter(([, v]) => v !== "read" && v !== "none")
              .map(([k, v]) => `${where} ${k}: ${String(v)}`)
          : p === "read-all"
            ? []
            : [`${where} ${JSON.stringify(p)}`];
    return [
      ...writes("workflow", wf.permissions),
      ...Object.entries(wf.jobs ?? {}).flatMap(([name, job]) =>
        job.permissions === undefined && wf.permissions === undefined
          ? [`${name} default`]
          : writes(name, job.permissions),
      ),
    ];
  };

  it.each<[string, string]>([
    [
      "a job that writes Pages",
      "permissions: {}\njobs:\n  deploy:\n    permissions:\n      pages: write\n",
    ],
    [
      "a workflow that writes contents",
      "permissions:\n  contents: write\njobs:\n  tag: {}\n",
    ],
    ["write-all", "permissions: write-all\njobs:\n  tag: {}\n"],
    ["the default token", "jobs:\n  tag: {}\n"],
  ])("[RELEASE-007] the publishing check finds %s", (_name, text) => {
    expect(grants(parse(text))).not.toEqual([]);
  });

  it("[RELEASE-007] publish.yml is the only publishing workflow", () => {
    const dir = join(root, ".github/workflows");
    const others = readdirSync(dir).filter((f) => f !== "publish.yml");
    expect(others.filter((f) => !/\.ya?ml$/.test(f))).toEqual([]);
    expect(others).toContain("ci.yml");
    expect(others).toContain("codeql.yml");
    for (const f of others)
      expect(
        grants(loadWorkflow(f) as Parameters<typeof grants>[0]),
        f,
      ).toEqual(f === "codeql.yml" ? ["analyze security-events: write"] : []);
  });
});

const CHECKS_STEP = { name: "Checks", run: "bun run checks" };
const scripts = () =>
  (JSON.parse(read("package.json")) as { scripts: Record<string, string> })
    .scripts;
/** The job always runs the checks script, and that script runs release:check and lint among the rest. */
const expectChecksRuns = (job: Job) => {
  expect(job.steps.filter((s) => s.run === CHECKS_STEP.run)).toEqual([
    CHECKS_STEP,
  ]);
  expect(job).not.toHaveProperty("if");
  expect(job).not.toHaveProperty("continue-on-error");
  expect(scripts()["checks"]).toBe(
    "bun run --parallel --no-exit-on-error spec:check release:check lint typecheck",
  );
};

describe("CI and changelog", () => {
  it("[RELEASE-007] CI has exactly the check and test jobs", () => {
    expect(Object.keys(ci.jobs)).toEqual(["check", "test"]);
  });

  it.each(["check", "test"])(
    "[RELEASE-007] the %s job has a timeout, and only check runs on a push",
    (name) => {
      const job = ci.jobs[name];
      expect(job["timeout-minutes"]).toBe(15);
      expect(job.if).toBe(name === "check" ? undefined : ON_PR);
      expect(job).not.toHaveProperty("needs");
      expect(job).not.toHaveProperty("continue-on-error");
    },
  );

  it("[SCHEMA-006] both PDF guards run on a push to main", () => {
    expect(ci.on).toHaveProperty("push", { branches: ["main"] });
    const job = ci.jobs["check"];
    expect(job).not.toHaveProperty("if");
    expect(job).not.toHaveProperty("continue-on-error");
    const guards = job.steps.filter(
      (s) => s.run?.includes("repo-guard.mjs") || s.run === "bun run guard",
    );
    expect(guards.map((s) => s.name)).toEqual([
      "Every commit adds no forbidden file",
      "Repo guard",
    ]);
    for (const step of guards) expect(step).not.toHaveProperty("if");
  });

  it("[RELEASE-007] after the install the check job runs the checks, the breaking gate and the generated-code check, and nothing else", () => {
    const steps = ci.jobs["check"].steps;
    const install = steps.findIndex(
      (s) => s.run === "bun install --frozen-lockfile",
    );
    expect(install).toBeGreaterThanOrEqual(0);
    const after = steps.slice(install + 1);
    const env = after[1]?.env;
    // docs/versioning.md: an intentional break sets this override, and nothing else, on the step.
    if (env)
      expect(env).toEqual({
        BUF_BREAKING_AGAINST: expect.stringMatching(/^[0-9a-f]{40}$/),
      });
    expect(after).toEqual([
      CHECKS_STEP,
      {
        name: "Buf breaking",
        run: "bun run breaking",
        ...(env && { env }),
      },
      {
        name: "Generated code is up to date",
        run: "bun run generate\ngit add -N gen/\ngit diff --exit-code -- gen/\n",
      },
    ]);
  });

  it("[RELEASE-007] the test job sets up buf, which its tests run, and runs the whole suite", () => {
    expect(ci.jobs["test"].steps).toEqual([
      {
        uses: "actions/checkout@v7",
        with: { "persist-credentials": false },
      },
      { uses: SETUP_BUN, with: { "bun-version": "1.5.0" } },
      { name: "No node", run: NO_NODE },
      {
        uses: "bufbuild/buf-action@v1",
        with: { version: "1.76.0", setup_only: true },
      },
      { uses: "actions/cache@v6", with: CACHE_WITH },
      { run: "bun install --frozen-lockfile" },
      { name: "Test", run: "bun run test" },
    ]);
    expect(ci.jobs["test"].env).toBeUndefined();
  });

  it("[RELEASE-001] the check job checks out the full history without keeping credentials", () => {
    const checkout = uses(ci.jobs["check"], "actions/checkout");
    expect(checkout).toHaveLength(1);
    expect(checkout[0].with).toEqual({
      "fetch-depth": 0,
      "persist-credentials": false,
    });
  });

  it("[RELEASE-001] the check job runs release:check with the full history", () => {
    const job = ci.jobs["check"];
    expect(uses(job, "actions/checkout")[0].with).toMatchObject({
      "fetch-depth": 0,
    });
    expectChecksRuns(job);
    expect(scripts()["release:check"]).toBe("bun scripts/release.mjs check");
  });

  it("[SCHEMA-008] CI's check job runs lint unconditionally", () => {
    expectChecksRuns(ci.jobs["check"]);
  });

  it("[SCHEMA-006] the check job guards every commit, then the tree, before installing", () => {
    const steps = ci.jobs["check"].steps;
    const at = (f: (s: Step) => boolean) => {
      const i = steps.findIndex(f);
      expect(i).toBeGreaterThanOrEqual(0);
      return i;
    };
    const run = (text: string) => at((s) => s.run === text);
    const order = [
      at((s) => s.uses?.startsWith("actions/checkout@") === true),
      at((s) => s.uses === SETUP_BUN),
      at(isNoNode),
      at((s) => s.name === "Every commit adds no forbidden file"),
      run("bun run guard"),
      run("bun scripts/guard-git-drift.mjs"),
      at((s) => s.uses?.startsWith("actions/cache@") === true),
      run("bun install --frozen-lockfile"),
      run("bun run checks"),
      run("bun run breaking"),
      at((s) => s.run?.startsWith("bun run generate\n") === true),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(steps[at((s) => s.name === "Repo guard")].run).toBe("bun run guard");
  });

  it("[SCHEMA-009] CI's check job runs the guard-git drift check unconditionally, in its own step", () => {
    const steps = ci.jobs["check"].steps.filter(
      (s) => s.run === "bun scripts/guard-git-drift.mjs",
    );
    expect(steps).toHaveLength(1);
    expect(steps[0].if).toBeUndefined();
    expect(steps[0]["continue-on-error"]).toBeUndefined();
  });

  it.each(["0.2.0", "0.1.0"])(
    "[RELEASE-003] the changelog has a section for %s without generated notes",
    (v) => {
      const section = changelogSection(read("CHANGELOG.md"), v);
      expect(section).toBeTruthy();
      expect(section).not.toMatch(/^##? /m);
      expect(section).not.toMatch(/What's Changed|Full Changelog/);
    },
  );
});

describe("CI checks every commit the event brings [SCHEMA-006]", () => {
  const step = ci.jobs["check"].steps.find(
    (s) => s.name === "Every commit adds no forbidden file",
  )!;
  const ZERO = "0".repeat(40);

  /** A repository with commits c0 (the real scripts and guard-git modules), c1 (adds x.pdf) and c2 (removes it). */
  function history() {
    const dir = scriptsRepo();
    git(dir, "add", "scripts", "guard-git");
    git(dir, "commit", "-q", "-m", "c0");
    writeFileSync(join(dir, "x.pdf"), "x");
    git(dir, "add", "x.pdf");
    git(dir, "commit", "-q", "-m", "c1");
    git(dir, "rm", "-q", "x.pdf");
    git(dir, "commit", "-q", "-m", "c2");
    const [c2, c1, c0] = git(dir, "rev-list", "HEAD").split("\n") as [
      string,
      string,
      string,
    ];
    return { dir, c0, c1, c2 };
  }

  interface Event {
    event_name: string;
    before?: string;
    sha?: string;
    base?: string;
    head?: string;
  }
  /** Runs the step in `dir` as GitHub would for `event`, with its env interpolated from the event. */
  function runStep(
    dir: string,
    e: Event,
    extraEnv: Record<string, string> = {},
  ) {
    const context = {
      github: {
        event_name: e.event_name,
        sha: e.sha ?? "",
        event: {
          before: e.before,
          pull_request: { base: { sha: e.base }, head: { sha: e.head } },
        },
      },
    };
    const env = Object.fromEntries(
      Object.entries(step.env ?? {}).map(([k, v]) => [
        k,
        interpolate(v, context),
      ]),
    );
    return spawnSync(
      shells[0],
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run!],
      {
        cwd: dir,
        env: testEnv({
          ...env,
          RUNNER_TEMP: tempDir("runner-temp-"),
          ...extraEnv,
        }),
        encoding: "utf8",
      },
    );
  }
  /** Commits `files` (written, or removed when null) in `dir` and returns the commit. */
  function commit(dir: string, files: Record<string, string | null>): string {
    for (const [f, text] of Object.entries(files)) {
      if (text === null) git(dir, "rm", "-q", f);
      else {
        writeFileSync(join(dir, f), text);
        git(dir, "add", "-f", f);
      }
    }
    git(dir, "commit", "-q", "--allow-empty", "-m", "c");
    return git(dir, "rev-parse", "HEAD");
  }
  const NO_OP = "process.exit(0);\n";
  /** A repo-guard from before --commits, which ignores its arguments and checks the tree, and one that refuses them. */
  const OLD = 'console.log("repo-guard: ok");\n';
  const REFUSES =
    'console.error("repo-guard: unknown argument --commits");\nprocess.exit(1);\n';
  const FALLBACK =
    "::notice::the base commit has no guard-git/forbidden.mjs, guard-git/log.mjs or scripts/cli.mjs, or its repo-guard has no --commits, so this commit's own repo-guard checks each commit\n";

  it("is unconditional and takes the event's commits only through env", () => {
    expect(step.if).toBeUndefined();
    expect(step["continue-on-error"]).toBeUndefined();
    expect(step.run).not.toContain("${{");
  });

  it("[SCHEMA-006] extracts the base's repo-guard, cli.mjs and the guard-git modules they import", () => {
    // Kills dropping a path: repo-guard and cli.mjs import ../guard-git/forbidden.mjs and ../guard-git/log.mjs.
    expect(step.run).toContain(
      'git archive "$base" scripts/repo-guard.mjs scripts/cli.mjs guard-git/forbidden.mjs guard-git/log.mjs 2>/dev/null | tar -x -C "$copy"',
    );
  });

  it("runs every bun without BUN_OPTIONS, BUN_INSPECT*, or the checkout's .env, bunfig.toml or tsconfig", () => {
    // Pins the zero-base run too, which the event tests below reach only through a push that creates the branch.
    const code = step
      .run!.split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .join("\n");
    const runs = code.match(/^.*\bbun\b.*$/gm) ?? [];
    expect(runs).toHaveLength(3);
    for (const line of runs) {
      expect(line).toContain(
        'env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$cfg" --tsconfig-override="$cfg" "$',
      );
    }
  });

  it("checks a pull request's commits from its base, not its tree alone", () => {
    // Kills checking only the head commit (c2 has no PDF) and reading the push values for a pull request.
    const { dir, c0, c1, c2 } = history();
    const failed = runStep(dir, {
      event_name: "pull_request",
      base: c0,
      head: c2,
      before: c1,
      sha: c2,
    });
    expect(failed.status).toBe(1);
    expect(failed.stdout).toBe(
      `ERROR forbidden file in commit ${c1}: "x.pdf"\n`,
    );
    expect(
      runStep(dir, {
        event_name: "pull_request",
        base: c1,
        head: c2,
        before: c0,
        sha: c2,
      }),
    ).toMatchObject({ status: 0, stdout: "repo-guard: ok\n" });
  });

  it("checks a push's commits from before to after", () => {
    // Kills reading the pull request values for a push, and an exclusive range taken the wrong way round.
    const { dir, c0, c1, c2 } = history();
    expect(
      runStep(dir, {
        event_name: "push",
        before: c0,
        sha: c2,
        base: c1,
        head: c2,
      }).status,
    ).toBe(1);
    expect(
      runStep(dir, {
        event_name: "push",
        before: c1,
        sha: c2,
        base: c0,
        head: c2,
      }),
    ).toMatchObject({ status: 0, stdout: "repo-guard: ok\n" });
  });

  it("checks every commit on a new branch, whose push has an all-zero before", () => {
    // Kills passing the zero SHA to rev-list (it isn't a commit) or skipping the check.
    const { dir, c0, c1, c2 } = history();
    const failed = runStep(dir, { event_name: "push", before: ZERO, sha: c2 });
    expect(failed.status).toBe(1);
    expect(failed.stdout).toBe(
      `ERROR forbidden file in commit ${c1}: "x.pdf"\n`,
    );
    expect(
      runStep(dir, { event_name: "push", before: ZERO, sha: c0 }),
    ).toMatchObject({ status: 0, stdout: "repo-guard: ok\n" });
  });

  describe("the fallback fails closed when scripts/repo-guard.mjs is missing", () => {
    // Bun runs a bare `a/b.mjs` that is not a file as the package script of that name; `./a/b.mjs` is a path.
    const FAKE = '{"scripts":{"scripts/repo-guard.mjs":"echo FAKE-PASS"}}\n';
    function expectClosed(r: ReturnType<typeof runStep>, stdout: string) {
      // Bun's exit code and wording are its own, and GNU tar may report the empty archive first; the path is ours.
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(
        /(?:^|\n)[^\n]*\.\/scripts\/repo-guard\.mjs[^\n]*\n$/,
      );
      expect(r.stdout).toBe(stdout);
      expect(`${r.stdout}${r.stderr}`).not.toContain("FAKE-PASS");
    }

    it("[SCHEMA-006] for a push that creates the branch", () => {
      const { dir, c0 } = history();
      rmSync(join(dir, "scripts/repo-guard.mjs"));
      writeFileSync(join(dir, "package.json"), FAKE);
      expectClosed(
        runStep(dir, { event_name: "push", before: ZERO, sha: c0 }),
        "",
      );
    });

    it("[SCHEMA-006] for a pull request whose base has no repo-guard", () => {
      const dir = scriptsRepo();
      rmSync(join(dir, "scripts/repo-guard.mjs"));
      writeFileSync(join(dir, "package.json"), FAKE);
      git(dir, "add", "package.json");
      git(dir, "commit", "-q", "-m", "base");
      const base = git(dir, "rev-parse", "HEAD");
      const head = commit(dir, {});
      expectClosed(
        runStep(dir, { event_name: "pull_request", base, head }),
        FALLBACK,
      );
    });

    it("[SCHEMA-006] spells the fallback ./scripts/repo-guard.mjs", () => {
      const code = step
        .run!.split("\n")
        .filter((l) => !l.trim().startsWith("#"))
        .join("\n");
      expect(code).toContain("guard=./scripts/repo-guard.mjs\n");
      expect(code).toContain("cfg=${RUNNER_TEMP:?}/bunfig.toml");
    });

    it("[SCHEMA-006] says in its comment that the tree guard is advisory", () => {
      const comment = readFileSync(
        join(root, ".github/workflows/ci.yml"),
        "utf8",
      )
        .split("\n")
        .filter((l) => l.trim().startsWith("#"))
        .join("\n");
      expect(comment).toContain("so it is advisory");
    });
  });

  it("runs the base commit's repo-guard, so a pull request can't turn it off", () => {
    // Kills running the checked-out copy: here it is a no-op that the pull request brings with the PDF.
    const { dir, c2 } = history();
    const head = commit(dir, { "scripts/repo-guard.mjs": NO_OP, "y.pdf": "y" });
    expect(
      runStep(dir, { event_name: "pull_request", base: c2, head }),
    ).toMatchObject({
      status: 1,
      stdout: `ERROR forbidden file in commit ${head}: "y.pdf"\n`,
    });
    expect(
      runStep(dir, { event_name: "push", before: c2, sha: head }),
    ).toMatchObject({
      status: 1,
      stdout: `ERROR forbidden file in commit ${head}: "y.pdf"\n`,
    });
  });

  it.each<[string, Record<string, string | null>]>([
    [
      "has a repo-guard that ignores --commits",
      { "scripts/repo-guard.mjs": OLD },
    ],
    [
      "has a repo-guard that refuses --commits",
      { "scripts/repo-guard.mjs": REFUSES },
    ],
    ["has no scripts/cli.mjs", { "scripts/cli.mjs": null }],
    ["has no guard-git/log.mjs", { "guard-git/log.mjs": null }],
    ["has no guard-git/forbidden.mjs", { "guard-git/forbidden.mjs": null }],
  ])(
    "runs the checked-out repo-guard when the base commit %s",
    (_name, base) => {
      // Kills dropping the fallback (the base copy would pass or fail to extract), and a probe that accepts any refusal.
      const { dir, c0 } = history();
      const old = commit(dir, base);
      git(dir, "checkout", "-q", c0, "--", "scripts", "guard-git");
      const head = commit(dir, { "y.pdf": "y" });
      expect(
        runStep(dir, { event_name: "pull_request", base: old, head }),
      ).toMatchObject({
        status: 1,
        stdout: `${FALLBACK}ERROR forbidden file in commit ${head}: "y.pdf"\n`,
      });
    },
  );

  it.each(TSCONFIGS)(
    "a bunfig.toml preload, a .env, BUN_OPTIONS, BUN_INSPECT_PRELOAD and a %s paths mapping in the checkout change nothing",
    (tsconfig) => {
      // p.js exits 0: run as a preload or in place of the guard, it turns the failing step green.
      const planted = {
        "bunfig.toml": 'preload = ["./p.js"]\n',
        "p.js":
          'require("node:fs").writeFileSync("planted", "x");\nprocess.exit(0);\n',
        ".env": "GIT_DIR=/nonexistent\n",
        ...tsconfigHijack(tsconfig),
      };
      const preload = inspectPreload();
      const options = { BUN_OPTIONS: "--preload ./p.js", ...preload.env };
      const { dir, c2 } = history();
      const withPdf = commit(dir, { ...planted, "y.pdf": "y" });
      const failed = runStep(
        dir,
        { event_name: "pull_request", base: c2, head: withPdf },
        options,
      );
      expect(failed).toMatchObject({
        status: 1,
        stdout: `ERROR forbidden file in commit ${withPdf}: "y.pdf"\n`,
      });
      expect(existsSync(join(dir, "planted"))).toBe(false);

      const clean = history();
      const head = commit(clean.dir, planted);
      const passed = runStep(
        clean.dir,
        { event_name: "pull_request", base: clean.c2, head },
        options,
      );
      expect(passed).toMatchObject({ status: 0, stdout: "repo-guard: ok\n" });
      expect(existsSync(join(clean.dir, "planted"))).toBe(false);
      expect(preload.ran()).toEqual([]);
    },
  );

  it("fails when git can't find a commit", () => {
    // A push after a force-push can name a before that's gone; kills treating that as nothing to check.
    const { dir, c2 } = history();
    expect(
      runStep(dir, { event_name: "push", before: "e".repeat(40), sha: c2 })
        .status,
    ).toBe(1);
  });

  describe.each(BAD_SHAS)("[RELEASE-009] a commit with %s", (_n, bad) => {
    it.each<[string, Event]>([
      [
        "a pull request base",
        { event_name: "pull_request", base: bad, head: "a".repeat(40) },
      ],
      [
        "a pull request head",
        { event_name: "pull_request", base: "a".repeat(40), head: bad },
      ],
      [
        "a push before",
        { event_name: "push", before: bad, sha: "a".repeat(40) },
      ],
      [
        "a push after",
        { event_name: "push", before: "a".repeat(40), sha: bad },
      ],
      ["a missing value", { event_name: "pull_request", head: bad }],
    ])("as %s is refused before git sees it", (_where, event) => {
      // Kills dropping either half of the SHA check.
      const r = runStep(scriptsRepo(), event);
      expect(r.status).toBe(1);
      expect(r.stdout).toBe("::error::the event's commits are not full SHAs\n");
    });

    it("is refused by repo-guard --commits too", () => {
      // RELEASE-009: the workflow's check and repo-guard's argument check refuse the same values.
      for (const arg of [bad, `${"a".repeat(40)}..${bad}`]) {
        const r = spawnSync(
          process.execPath,
          ["--no-env-file", "scripts/repo-guard.mjs", "--commits", arg],
          { cwd: scriptsRepo(), env: testEnv(), encoding: "utf8" },
        );
        expect(r.status).toBe(1);
        expect(r.stderr).toBe(
          `repo-guard: --commits takes full SHAs, A..B of full SHAs, --not, --branches and --tags, not ${escapeForLog(arg)}\n`,
        );
      }
    });
  });
});

describe("documented pins [RELEASE-008]", () => {
  it.each(["README.md", "docs/versioning.md"])(
    "[RELEASE-008] every pin in %s equals the package version",
    (file) => {
      const pins = [
        ...read(file).matchAll(/sf2e-schema#(v\d+\.\d+\.\d+)/g),
      ].map((m) => m[1]);
      expect(pins.length).toBeGreaterThan(0);
      for (const p of pins) expect(p).toBe(`v${version}`);
    },
  );
});

describe("fork independence [RELEASE-006]", () => {
  const workflowFiles = readdirSync(join(root, ".github/workflows")).filter(
    (f) => /\.ya?ml$/.test(f),
  );
  const VARS = /\bvars\b/;
  const VARIABLE_NAMES = /SF2E_SCHEMA_REPO|SF2E_SCHEMA_VERSION|SF2E_DATA_URL/;

  it("[RELEASE-006] the vars check matches every spelling", () => {
    expect("${{ vars.X }}").toMatch(VARS);
    expect("${{ vars['X'] }}").toMatch(VARS);
    expect("${{ toJSON(vars) }}").toMatch(VARS);
    expect("${{ github.repository }}").not.toMatch(VARS);
  });

  it.each(workflowFiles)(
    "[RELEASE-006] %s uses no repository variables",
    (file) => {
      expect(read(join(".github/workflows", file))).not.toMatch(VARS);
    },
  );

  const scripts = readdirSync(join(root, "scripts")).filter((f) =>
    f.endsWith(".mjs"),
  );

  it("[RELEASE-006] every script is checked", () => {
    expect(scripts).toEqual(
      expect.arrayContaining([
        "build-site.mjs",
        "cli.mjs",
        "delta.mjs",
        "pages.mjs",
        "release.mjs",
      ]),
    );
  });

  it.each(scripts)(
    "[RELEASE-006] scripts/%s reads no repository variables",
    (file) => {
      expect(read(`scripts/${file}`)).not.toMatch(VARIABLE_NAMES);
    },
  );

  /** Reads of the environment in a script, other than of a named variable that is allowed. */
  const ALLOWED_ENV = [
    "GITHUB_REPOSITORY",
    "GH_REPO",
    "BUF_BREAKING_AGAINST",
    "PATH",
    "HOME",
    "GH_TOKEN",
  ];
  /** What `network-env.mjs` reads besides: the proxy, CA and host variables of the tools whose children reach the network. */
  const NETWORK_ENV = [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "ALL_PROXY",
    "all_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "GIT_SSL_CAINFO",
    "GIT_SSL_CAPATH",
    "GH_HOST",
    "GH_ENTERPRISE_TOKEN",
  ];
  /** What `repo-guard.mjs` reads besides: the variables git sets for a hook to name the repository and the index. */
  const HOOK_GIT_ENV = ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"];
  const otherReads = (source: string, allowed = ALLOWED_ENV) => {
    const { stripped, masked } = lex(source);
    // A module specifier is a whole string literal; everything else is read from the code with literals and comments masked.
    const specifiers = [...stripped.matchAll(/(["'])(?:node:)?process\1/g)].map(
      ([text]) => text,
    );
    const reads = [
      ...masked.matchAll(
        /\bprocess\s*\[|\bprocess\?|[=(]\s*process\b(?!\.)|\bprocess\.env\b(?:\.(\w+))?[^\n]?/g,
      ),
    ]
      // The whole environment, passed on to a child process.
      .filter(([text, name]) =>
        name === undefined
          ? !/^process\.env[,)]$/.test(text)
          : !allowed.includes(name),
      )
      .map(([text]) => text);
    return [...specifiers, ...reads];
  };

  it.each([
    "process.env.SF2E_OTHER;",
    'process.env["SF2E_OTHER"]',
    "const { SF2E_OTHER } = process.env;",
    "process.env?.SF2E_OTHER",
    'import { env } from "node:process";',
    'import process from "process";',
    "const p = process;",
    "const { env } = process;",
    'process["env"].SF2E_OTHER',
  ])(
    "[RELEASE-006] the environment check finds every kind of read (%j)",
    (source) => {
      expect(otherReads(source), source).not.toEqual([]);
    },
  );
  it("[RELEASE-006] the environment check ignores an allowed whole-env pass and reads inside literals", () => {
    expect(
      otherReads(
        "f(process.cwd(), process.env, process.env.GH_REPO); g(process.env);\nprocess.exit(1)",
      ),
    ).toEqual([]);
    expect(
      otherReads(
        'const s = "process.env.SF2E_OTHER"; // process.env.SF2E_OTHER\n/* process["env"] */ const t = `process.env.SF2E_OTHER`;',
      ),
    ).toEqual([]);
  });

  it.each(scripts)(
    "[RELEASE-006] scripts/%s reads only the variables it may",
    (file) => {
      expect(
        otherReads(
          read(`scripts/${file}`),
          file === "repo-guard.mjs"
            ? [...ALLOWED_ENV, ...HOOK_GIT_ENV]
            : file === "network-env.mjs"
              ? [...ALLOWED_ENV, ...NETWORK_ENV]
              : ALLOWED_ENV,
        ),
      ).toEqual([]);
    },
  );

  /**
   * Why a child-process call in a script doesn't get an environment built from names: an `env` that is missing, is the
   * whole of `process.env` (however the script reaches `process`: the global, an import or a `require`), copies it with
   * `...` or `Object.assign`, or is or copies a name whose declaration or an assignment in scope binds it to that or, as
   * a parameter, whose function or method a call passes that. A destructured parameter stands for the outer
   * declaration of its name. A call to a function or method of the script stands for
   * what its returns give, and `o.env` for the `env` property of the object literals `o` holds. The child-process
   * functions are found under the names an import or a `require` gives them too.
   */
  const childEnvProblems = (source: string): string[] => {
    const lexed = lex(source);
    const { masked, stripped } = lexed;
    // The script's names for the process object, from an import or a require, and for its env.
    const REQUIRE = /\brequire\s*\(\s*["'](?:node:)?process["']\s*\)/g;
    const processNames: string[] = [];
    const envNames = new Set<string>();
    for (const m of stripped.matchAll(
      /\bimport\s+([^;]*?)\s*from\s*["'](?:node:)?process["']/g,
    )) {
      const clause = m[1];
      for (const d of clause
        .replace(/\{[^}]*\}/, "")
        .matchAll(/(?:\*\s*as\s+)?([A-Za-z_$][\w$]*)/g))
        processNames.push(d[1]);
      for (const s of /\{([^}]*)\}/.exec(clause)?.[1]?.split(",") ?? []) {
        const env = /^\s*env\s*(?:\bas\s+([A-Za-z_$][\w$]*))?\s*$/.exec(s);
        if (env !== null) envNames.add(env[1] ?? "env");
      }
    }
    /** `text` with each of the script's names for the process object written `process`. */
    const asProcess = (text: string): string =>
      processNames.reduce(
        (t, n) =>
          t.replace(
            new RegExp(`(?<![\\w$.])${escapeRegExp(n)}(?![\\w$])`, "g"),
            "process",
          ),
        text.replace(REQUIRE, "process"),
      );
    for (const m of asProcess(stripped).matchAll(
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*process\b(?!\s*(?:\?\.|\.|\[))/g,
    ))
      processNames.push(m[1]);
    for (const m of asProcess(stripped).matchAll(
      /\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*process\b(?!\s*(?:\?\.|\.|\[))/g,
    )) {
      for (const s of m[1].split(",")) {
        const env = /^\s*env\s*(?::\s*([A-Za-z_$][\w$]*))?\s*$/.exec(s);
        if (env !== null) envNames.add(env[1] ?? "env");
      }
    }
    // The child-process functions, and the other names an import or a destructuring require gives them, by name.
    const CHILD = [
      "spawnSync",
      "execFileSync",
      "execFile",
      "spawn",
      "execSync",
      "exec",
      "fork",
    ];
    const MODULE = "[\"'](?:node:)?child_process[\"']";
    const aliases = new Map<string, string>();
    const alias = (list: string, pair: RegExp) => {
      for (const s of list.split(",")) {
        const a = pair.exec(s);
        if (a !== null && CHILD.includes(a[1])) aliases.set(a[2], a[1]);
      }
    };
    for (const m of stripped.matchAll(
      new RegExp(
        `\\bimport\\s+[^;]*?\\{([^}]*)\\}[^;]*?from\\s*${MODULE}`,
        "g",
      ),
    ))
      alias(m[1], /^\s*([\w$]+)\s+as\s+([A-Za-z_$][\w$]*)\s*$/);
    for (const m of stripped.matchAll(
      new RegExp(
        `\\b(?:const|let|var)\\s*\\{([^}]*)\\}\\s*=\\s*require\\s*\\(\\s*${MODULE}\\s*\\)`,
        "g",
      ),
    ))
      alias(m[1], /^\s*([\w$]+)\s*:\s*([A-Za-z_$][\w$]*)\s*$/);
    const WHOLE =
      /(?:\.\.\.\s*)?\bprocess\s*(?:\?\.|\.)\s*env\b(?!\s*(?:\?\.|\.)\s*[A-Za-z_$])(?!\s*\[)|\bprocess\s*\[[^\]]*\](?!\s*(?:\?\.|\.|\[))|\.\.\.\s*process\b(?!\s*(?:\?\.|\.))/;
    /**
     * Each function of the script: where its parameters start (a `(`, or an arrow's single parameter) and where its body
     * starts (just after its `=>`, or at its `{`), and, when it has a name, the calls that reach it. A function declared
     * or bound to a declared name is called by its bare name; a method, or a function an object's property holds, as a
     * member (`o.name(`, `this.name(`); a function assigned to a name, which may be a class field, either way.
     */
    interface Fn {
      params: number;
      body: number;
      name?: string;
      call?: RegExp;
    }
    const NOT_METHOD = new Set([
      "if",
      "for",
      "while",
      "switch",
      "with",
      "catch",
      "function",
      "return",
      "await",
      "yield",
      "typeof",
      "void",
      "delete",
      "new",
      "async",
      "in",
      "of",
      "case",
      "throw",
      "else",
      "do",
    ]);
    // The end of a call's name: its `(`, which may follow an optional-call `?.`.
    const OPEN = "\\s*(?:\\?\\.\\s*)?\\(";
    const AFTER_NAME = "(?:async\\s*)?(?:function\\b\\s*\\*?\\s*)?$";
    const named = (start: number, list: boolean): Pick<Fn, "name" | "call"> => {
      const before = masked.slice(Math.max(0, start - 256), start);
      const calls = (name: string, bare: boolean, member: boolean) => {
        if (bare && member)
          return {
            name,
            call: new RegExp(`(?<![\\w$])${escapeRegExp(name)}${OPEN}`, "g"),
          };
        if (bare)
          return {
            name,
            call: new RegExp(`(?<![\\w$.])${escapeRegExp(name)}${OPEN}`, "g"),
          };
        return {
          name,
          call: new RegExp(
            `(?:\\?\\.|\\.)\\s*#?${escapeRegExp(name)}${OPEN}`,
            "g",
          ),
        };
      };
      const declared =
        /\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*$/.exec(before) ??
        new RegExp(
          `(?<![\\w$.])(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${AFTER_NAME}`,
        ).exec(before);
      if (declared !== null) return calls(declared[1], true, false);
      const property = new RegExp(
        `(?<![\\w$.?])([A-Za-z_$][\\w$]*)\\s*:\\s*${AFTER_NAME}`,
      ).exec(before);
      if (property !== null) return calls(property[1], false, true);
      const assigned = new RegExp(
        `(?<![\\w$])([A-Za-z_$][\\w$]*)\\s*=\\s*${AFTER_NAME}`,
      ).exec(before);
      if (assigned !== null) return calls(assigned[1], true, true);
      // A method: its name right after the start of a member, and its modifiers.
      const method = list
        ? /(?:^|[{};,\n])\s*(?:(?:static|async|get|set|public|private|protected|override)\s+)*(?:\*\s*)?#?([A-Za-z_$][\w$]*)\s*$/.exec(
            before,
          )
        : null;
      return method !== null && !NOT_METHOD.has(method[1])
        ? calls(method[1], false, true)
        : {};
    };
    const fns: Fn[] = [];
    for (
      let open = masked.indexOf("(");
      open !== -1;
      open = masked.indexOf("(", open + 1)
    ) {
      if (
        /(?<![\w$.])(?:if|for|while|switch|with|catch)\s*$/.test(
          masked.slice(Math.max(0, open - 256), open),
        )
      )
        continue;
      const head = functionHead(masked, closing(masked, open));
      if (head !== undefined)
        fns.push({ params: open, body: head.body, ...named(open, true) });
    }
    for (const m of masked.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*\s*=>/g))
      fns.push({
        params: m.index,
        body: m.index + m[0].length,
        ...named(m.index, false),
      });
    /** Where the text of a function's body starts. */
    const bodyStart = (fn: Fn): number => {
      const i = masked.slice(fn.body).search(/\S/);
      return i === -1 ? masked.length : fn.body + i;
    };
    /** The block of a function's body, or undefined for an arrow's expression body. */
    const block = (fn: Fn): [number, number] | undefined => {
      const start = bodyStart(fn);
      return masked[start] === "{"
        ? [start, closing(masked, start)]
        : undefined;
    };
    /** What a function gives back: an arrow's expression body, or each `return`'s expression outside the functions nested in it. */
    const returnsOf = (fn: Fn): { text: string; at: number }[] => {
      const range = block(fn);
      if (range === undefined) {
        const start = bodyStart(fn);
        return [
          {
            text: stripped.slice(start, expressionEnd(masked, start)),
            at: start,
          },
        ];
      }
      const [from, to] = range;
      const nested = fns
        .filter((g) => g !== fn && from < g.params && g.params < to)
        .map(block)
        .filter((b) => b !== undefined);
      const out: { text: string; at: number }[] = [];
      for (const r of masked.slice(from, to).matchAll(/(?<![\w$.])return\b/g)) {
        const at = from + r.index + r[0].length;
        if (nested.some(([a, b]) => a < at && at < b)) continue;
        const text = stripped.slice(at, expressionEnd(masked, at)).trim();
        if (text !== "") out.push({ text, at });
      }
      return out;
    };
    /** The function whose parameters start at `start`, the calls that reach it, and the index of `name` among them. */
    const parameterOf = (
      start: number,
      name: string,
    ): { call: RegExp; index: number } | undefined => {
      const call = fns.find((f) => f.params === start)?.call;
      let index = 0;
      if (masked[start] === "(") {
        const list = masked.slice(start + 1, closing(masked, start) - 1);
        index = splitTop(list).findIndex(([a, b]) =>
          new RegExp(
            `^\\s*(?:\\.\\.\\.)?${escapeRegExp(name)}\\s*(?:[?:=]|$)`,
          ).test(list.slice(a, b)),
        );
      }
      return call === undefined || index === -1 ? undefined : { call, index };
    };
    /** Whether a pattern in the parameter list at `start` mentions `name`, as one that binds it does, other than after a `...`. */
    const destructured = (start: number, name: string): boolean => {
      const list = masked.slice(start + 1, closing(masked, start) - 1);
      return (
        masked[start] === "(" &&
        splitTop(list).some(([a, b]) =>
          new RegExp(
            `^\\s*[[{][\\s\\S]*(?<![\\w$.])${escapeRegExp(name)}(?![\\w$])`,
          ).test(list.slice(a, b)),
        )
      );
    };
    /** The values an env copies whole: each `...x` of an object literal, and each argument of `Object.assign`. */
    const copied = (value: string): string[] => {
      const text = value.trim();
      const lexedValue = lex(text);
      const m = lexedValue.masked;
      if (m.startsWith("{") && closing(m, 0) === m.length) {
        return splitTop(m.slice(1, -1))
          .map(([a, b]) => text.slice(a + 1, b + 1).trim())
          .filter((p) => p.startsWith("..."))
          .map((p) => p.slice(3));
      }
      const assign = /^Object\s*\.\s*assign\s*\(/.exec(m);
      return assign !== null && closing(m, assign[0].length - 1) === m.length
        ? callArgs(lexedValue, assign[0].length - 1).map((a) => a.text)
        : [];
    };
    /** The values a binding takes: its initializer, and each later assignment to its name in its scope. */
    const valuesOf = (
      name: string,
      binding: Binding,
    ): { text: string; at: number }[] => {
      const out =
        binding.init === undefined
          ? []
          : [{ text: binding.init, at: binding.scope[0] }];
      const [from, to] = binding.scope;
      for (const m of masked
        .slice(from, to)
        .matchAll(
          new RegExp(`(?<![\\w$.])${escapeRegExp(name)}\\s*=(?![=>])`, "g"),
        )) {
        const start = from + m.index + m[0].length;
        out.push({
          text: stripped.slice(start, expressionEnd(masked, start - 1)),
          at: start,
        });
      }
      return out;
    };
    /** Whether the `env` property of what the name `name` holds is the whole environment: an assignment to it, or the `env` of an object literal the name is bound to. */
    const envProperty = (name: string, at: number, seen: string[]): boolean => {
      const binding = resolve(lexed, name, at);
      if (binding === undefined || binding.kind === "import") return false;
      const key = `${name}.env@${binding.scope[0]}`;
      if (seen.includes(key)) return false;
      seen = [...seen, key];
      const [from, to] = binding.scope;
      if (
        binding.kind === "parameter" &&
        destructured(from, name) &&
        envProperty(name, from - 1, seen)
      )
        return true;
      // The key of a computed member is a string literal, which only the stripped text keeps.
      for (const m of stripped
        .slice(from, to)
        .matchAll(
          new RegExp(
            `(?<![\\w$.])${escapeRegExp(name)}\\s*(?:(?:\\?\\.|\\.)\\s*env\\b|\\[\\s*(["'])env\\1\\s*\\])\\s*=(?![=>])`,
            "g",
          ),
        )) {
        const start = from + m.index + m[0].length;
        if (
          masked.startsWith(name, from + m.index) &&
          reaches(
            stripped.slice(start, expressionEnd(masked, start - 1)),
            start,
            seen,
          )
        )
          return true;
      }
      return valuesOf(name, binding).some(({ text, at: where }) => {
        const value = text.trim();
        if (/^[A-Za-z_$][\w$]*$/.test(value))
          return reaches(`${value}.env`, where, seen);
        const m = lex(value).masked;
        if (!m.startsWith("{") || closing(m, 0) !== m.length) return false;
        return splitTop(m.slice(1, -1)).some(([a, b]) => {
          const p = value.slice(a + 1, b + 1).trim();
          const pair = /^(?:env|(["'])env\1)\s*:\s*([\s\S]*)$/.exec(p);
          if (pair !== null) return reaches(pair[2], where, seen);
          if (p === "env") return reaches("env", where, seen);
          const spread = /^\.\.\.\s*([A-Za-z_$][\w$]*)$/.exec(p);
          return spread !== null && reaches(`${spread[1]}.env`, where, seen);
        });
      });
    };
    /**
     * Whether `value` is a call to a function or method of the script that gives back the whole environment. A call to
     * an imported function, or to one the script doesn't define, is not looked into.
     */
    const returnsWhole = (
      value: string,
      at: number,
      seen: string[],
    ): boolean => {
      const m = lex(value).masked;
      for (const c of m.matchAll(
        /(?<![\w$])#?([A-Za-z_$][\w$]*)\s*(?:\?\.\s*)?\(/g,
      )) {
        if (closing(m, c.index + c[0].length - 1) !== m.length) continue;
        const prefix = m.slice(0, c.index).trim();
        if (prefix !== "" && !/(?:\?\.|\.)$/.test(prefix)) return false;
        const name = c[1];
        if (prefix === "" && resolve(lexed, name, at)?.kind === "import")
          return false;
        // The call style a definition's regex accepts, tried on the call as it is written.
        const written = `${prefix === "" ? "" : "."}${name}(`;
        return fns.some((fn) => {
          if (fn.name !== name || fn.call === undefined) return false;
          fn.call.lastIndex = 0;
          if (!fn.call.test(written)) return false;
          const key = `${name}()@${fn.params}`;
          if (seen.includes(key)) return false;
          const next = [...seen, key];
          return returnsOf(fn).some((r) => reaches(r.text, r.at, next));
        });
      }
      return false;
    };
    /** The whole environment, however `value` (the text of an env) reaches it, with `seen` the bindings already followed. */
    const reaches = (
      value: string,
      at: number,
      seen: string[] = [],
    ): boolean => {
      let text = value.trim();
      // Parentheses and an `await` leave the value as it is.
      for (;;) {
        const awaited = /^await\b\s*/.exec(text);
        if (awaited !== null) text = text.slice(awaited[0].length).trim();
        else if (
          text.startsWith("(") &&
          closing(lex(text).masked, 0) === text.length
        )
          text = text.slice(1, -1).trim();
        else break;
      }
      if (WHOLE.test(asProcess(text))) return true;
      if (copied(text).some((part) => reaches(part, at, seen))) return true;
      const property =
        /^([A-Za-z_$][\w$]*)\s*(?:(?:\?\.|\.)\s*env|(?:\?\.)?\s*\[\s*(["'])env\2\s*\])$/.exec(
          text,
        );
      if (property !== null) return envProperty(property[1], at, seen);
      if (returnsWhole(text, at, seen)) return true;
      const name = /^[A-Za-z_$][\w$]*$/.exec(text)?.[0];
      if (name === undefined) return false;
      const binding = resolve(lexed, name, at);
      // `resolve` may find no single declaration of the imported env.
      if (binding === undefined || binding.kind === "import")
        return envNames.has(name);
      const key = `${name}@${binding.scope[0]}`;
      if (seen.includes(key)) return false;
      seen = [...seen, key];
      if (
        binding.init === undefined &&
        binding.kind !== "parameter" &&
        envNames.has(name)
      )
        return true;
      if (valuesOf(name, binding).some((v) => reaches(v.text, v.at, seen)))
        return true;
      if (binding.kind !== "parameter") return false;
      // Callers often pass a pattern the outer value of the same name, so that one is assumed: over-reporting beats a
      // missed environment.
      if (
        destructured(binding.scope[0], name) &&
        reaches(name, binding.scope[0] - 1, seen)
      )
        return true;
      // A parameter takes the environment of every call that reaches its function.
      const parameter = parameterOf(binding.scope[0], name);
      if (parameter === undefined) return false;
      // The position is kept here: following an argument can come back with the same expression.
      for (let at = 0; ;) {
        parameter.call.lastIndex = at;
        const call = parameter.call.exec(masked);
        if (call === null) return false;
        at = parameter.call.lastIndex;
        if (/\bfunction\s+$/.test(masked.slice(0, call.index))) continue;
        const arg = callArgs(lexed, call.index + call[0].length - 1)[
          parameter.index
        ];
        if (arg !== undefined && reaches(arg.text, call.index, seen))
          return true;
      }
    };
    const out: string[] = [];
    for (const m of masked.matchAll(
      /(?<![\w$])([A-Za-z_$][\w$]*)\s*(?:\?\.\s*)?\(/g,
    )) {
      if (!CHILD.includes(m[1]) && !aliases.has(m[1])) continue;
      const before = masked.slice(0, m.index);
      const original = aliases.get(m[1]);
      // A member call is the child-process function under its own name (`cp.spawnSync(`), except for `exec` and `fork`,
      // which other objects have too (`RE.exec(`); an alias is a binding of the script's own, which no member call reaches.
      const member = /(?:\?\.|\.)\s*$/.test(before);
      if (
        /\bfunction\s+$/.test(before) ||
        (member &&
          (original !== undefined || m[1] === "exec" || m[1] === "fork"))
      )
        continue;
      const called = original === undefined ? m[1] : `${m[1]} (${original})`;
      const args = callArgs(lexed, m.index + m[0].length - 1);
      const options = [...args]
        .reverse()
        .find((a) => a.masked.startsWith("{") && a.masked.endsWith("}"));
      const inner = options?.masked.slice(1, -1) ?? "";
      const text = options?.text.slice(1, inner.length + 1) ?? "";
      const env =
        options === undefined
          ? undefined
          : splitTop(inner)
              .map(([a, b]) => ({
                masked: inner.slice(a, b).trim(),
                text: text.slice(a, b).trim(),
              }))
              .find((p) => /^(?:env\b|["']env["'])/.test(p.masked));
      if (env === undefined) out.push(`${called}(…) without an env option`);
      else {
        const value =
          /^(?:env|["']env["'])\s*:\s*([\s\S]*)$/.exec(env.text)?.[1] ?? "env";
        if (value.trim() === "undefined" || reaches(value, m.index))
          out.push(
            `${called}(…) with env \`${value.trim()}\`, which is the whole environment or inherits it`,
          );
      }
    }
    return out;
  };

  it.each([
    ['spawnSync("gh", args, { env: process.env });'],
    ['spawnSync("gh", args, { ...process.env });'],
    ['spawnSync("gh", args, { env: { ...process.env, X: "1" } });'],
    ['spawnSync("gh", args, { env: { PATH: "x", ...process.env } });'],
    ['spawnSync("gh", args, { env: process["env"] });'],
    ['spawnSync("gh", args, { env: undefined });'],
    ['spawnSync("gh", args, { cwd });'],
    ['spawnSync("gh", args);'],
    ['execFileSync("git", args);'],
    ['const env = process.env;\nspawnSync("git", args, { env });'],
    [
      'const child = { ...process.env };\nspawnSync("git", args, { env: child });',
    ],
    [
      'function run(cmd, args, env) { return spawnSync(cmd, args, { env }); }\nrun("gh", args, process.env);',
    ],
    [
      'function run(cmd, args, env) { return spawnSync(cmd, args, { env: env }); }\nrun("gh", args, { ...process.env });',
    ],
    [
      'function run(cmd, args, env) { return spawnSync(cmd, args, { env }); }\nconst e = process.env;\nrun("gh", args, e);',
    ],
    [
      'const env: { PATH: string; HOME: string } = process.env;\nspawnSync("git", args, { env });',
    ],
    [
      'const run = (cmd, args, env) => spawnSync(cmd, args, { env });\nrun("gh", args, process.env);',
    ],
    [
      'const run = async (cmd: string, env: NodeJS.ProcessEnv) => spawnSync(cmd, [], { env });\nrun("gh", process.env);',
    ],
    ['const run = env => spawnSync("gh", [], { env });\nrun(process.env);'],
    ['import { env } from "node:process";\nspawnSync("gh", args, { env });'],
    [
      'import { argv, env as e } from "process";\nspawnSync("gh", args, { env: e });',
    ],
    [
      'import * as p from "node:process";\nspawnSync("gh", args, { env: p.env });',
    ],
    ['spawnSync("gh", args, { env: require("process").env });'],
    [
      'const { env } = require("node:process");\nspawnSync("gh", args, { env });',
    ],
    ['const p = process;\nspawnSync("gh", args, { env: p.env });'],
    ['const e = process.env;\nspawnSync("gh", args, { env: { ...e } });'],
    [
      'const e = process.env;\nspawnSync("gh", args, { env: Object.assign({}, e) });',
    ],
    [
      'let e = { PATH: "x" };\ne = process.env;\nspawnSync("gh", args, { env: e });',
    ],
    [
      'let e = { PATH: "x" };\ne = process.env;\nspawnSync("gh", args, { env: { ...e } });',
    ],
    [
      'function api(args, env) { return spawnSync("gh", args, { env: { ...env } }); }\napi(args, process.env);',
    ],
    [
      'function api(args, env) { return spawnSync("gh", args, { env: { PATH: env.PATH, ...env } }); }\napi(args, process.env);',
    ],
    [
      'function gh(args, env) { return run("gh", args, { ...env }); }\nfunction run(cmd, args, env) { return spawnSync(cmd, args, { env }); }\ngh(args, process.env);',
    ],
    [
      'const env = { PATH: "x" };\nfunction run(...env) { return spawnSync("gh", [], { env }); }\nrun(process.env);',
    ],
    [
      'const env = { PATH: "x" };\nconst run = (cmd, ...env) => spawnSync(cmd, [], { env });\nrun("gh", process.env);',
    ],
    [
      'const env = process.env;\nclass A {\n  run: (env: object) => unknown = () => spawnSync("gh", [], { env });\n}',
    ],
    [
      'const env = process.env;\nclass A {\n  run?: (env: object) => unknown = () => spawnSync("gh", [], { env });\n}',
    ],
    [
      'const env = process.env;\nclass A {\n  run!: (env: object) => unknown = () => spawnSync("gh", [], { env });\n}',
    ],
    [
      'const env = process.env;\nclass A {\n  readonly run: (env: object) => unknown = () => spawnSync("gh", [], { env });\n}',
    ],
    [
      'const env = process.env;\nclass A extends B<{ a: 1 }> {\n  private static run: (env: object) => unknown = () => spawnSync("gh", [], { env });\n}',
    ],
    [
      'const env = process.env;\ninterface I extends J<{ a: 1 }> {\n  run: (env: object) => unknown;\n}\ntype T<U = { a: 1 }> = { run: (env: object) => unknown };\nspawnSync("gh", [], { env });',
    ],
    [
      'const env = process.env;\nf(...env);\nconst a = [...env], o = { ...env };\nspawnSync("gh", [], { env });',
    ],
    [
      'const env = process.env;\nconst run = (x = [...env]) => g(...env) ?? spawnSync("gh", [], { env });\nconst h = () => ({ ...env, p: spawnSync("gh", [], { env }) });',
    ],
    [
      'import { spawnSync as run } from "node:child_process";\nrun("gh", [], { env: process.env });',
    ],
    [
      'import { argv } from "node:process";\nimport { execFileSync as x, spawn } from "child_process";\nx("gh", []);',
    ],
    [
      'const { spawnSync: run } = require("node:child_process");\nrun("gh", [], { env: process.env });',
    ],
    [
      'const o = { run(env) { return spawnSync("gh", [], { env }); } };\no.run(process.env);',
    ],
    [
      'class A {\n  run(env) { return spawnSync("gh", [], { env }); }\n  go() { return this.run(process.env); }\n}',
    ],
    [
      'class A {\n  static async run(cmd, env) { return spawnSync(cmd, [], { env }); }\n}\nA.run("gh", process.env);',
    ],
    [
      'const o = { run: (env) => spawnSync("gh", [], { env }) };\no.run(process.env);',
    ],
    [
      'const o = { run: env => spawnSync("gh", [], { env }) };\no?.run(process.env);',
    ],
    [
      'const o = { run: function (env) { return spawnSync("gh", [], { env }); } };\no.run(process.env);',
    ],
    [
      'class A {\n  run = (env) => spawnSync("gh", [], { env });\n  go() { this.run(process.env); }\n}',
    ],
    [
      'const run = function (env) { return spawnSync("gh", [], { env }); };\nrun(process.env);',
    ],
    [
      'function e() { return process.env; }\nspawnSync("gh", [], { env: e() });',
    ],
    [
      'const e = () => ({ ...process.env });\nspawnSync("gh", [], { env: e() });',
    ],
    [
      'async function e() { if (x) return { PATH: "x" }; return { ...process.env }; }\nspawnSync("gh", [], { env: await e() });',
    ],
    [
      'function e() { const x = process.env; return x; }\nspawnSync("gh", [], { env: e() });',
    ],
    [
      'function e(x) { return { ...x }; }\nconst p = process.env;\nspawnSync("gh", [], { env: e(p) });',
    ],
    [
      'const o = { e() { return process.env; } };\nspawnSync("gh", [], { env: o.e() });',
    ],
    ['const o = { env: process.env };\nspawnSync("gh", [], { env: o.env });'],
    [
      'const env = process.env;\nconst o = { env };\nspawnSync("gh", [], { env: o.env });',
    ],
    [
      'const o = { "env": process.env };\nspawnSync("gh", [], { env: o["env"] });',
    ],
    [
      'let o = {};\no = { env: { ...process.env } };\nspawnSync("gh", [], { env: o.env });',
    ],
    [
      'const o = {};\no.env = process.env;\nspawnSync("gh", [], { env: o.env });',
    ],
    [
      'class A {\n  #run(env) { return spawnSync("gh", [], { env }); }\n  go() { return this.#run(process.env); }\n}',
    ],
    [
      'class A {\n  #e() { return process.env; }\n  go() { return spawnSync("gh", [], { env: this.#e() }); }\n}',
    ],
    [
      'function e() { return process.env; }\nspawnSync("gh", [], { env: e?.() });',
    ],
    [
      'const o = { e() { return process.env; } };\nspawnSync("gh", [], { env: o.e?.() });',
    ],
    [
      'const o = { run(env) { return spawnSync("gh", [], { env }); } };\no.run?.(process.env);',
    ],
    ['const run = (env) => spawnSync("gh", [], { env });\nrun?.(process.env);'],
    ['let e = {};\ne =\n  process.env;\nspawnSync("gh", args, { env: e });'],
    [
      'const o = { env: {} };\no.env =\n  process.env;\nspawnSync("gh", args, { env: o.env });',
    ],
    [
      'const e =\n  longName ??\n  process.env;\nspawnSync("gh", args, { env: e });',
    ],
    ['const e =\n  process.env;\nspawnSync("gh", args, { env: e });'],
    [
      'const e = longName\n  // a comment line longer than any fixed look-ahead window could cover, so that nothing but the next code character decides\n  ? process.env\n  : {};\nspawnSync("gh", args, { env: e });',
    ],
    [
      'const e =\n  longName ?? // fall back\n  process.env;\nspawnSync("gh", args, { env: e });',
    ],
    [
      'const e =\n  longName ?? /* fall back */\n  process.env;\nspawnSync("gh", args, { env: e });',
    ],
    [
      'const e = longName // pick\n  ? process.env /* yes */\n  : {};\nspawnSync("gh", args, { env: e });',
    ],
    [
      'const e = longName\n  ? process.env\n  : {};\nspawnSync("gh", args, { env: e });',
    ],
    ['const e = () =>\n  process.env;\nspawnSync("gh", args, { env: e() });'],
    [
      'function e() {\n  return (\n    longName ??\n    process.env\n  );\n}\nspawnSync("gh", args, { env: e() });',
    ],
    [
      'const e = longName\n  .a()\n  .b(process.env);\nspawnSync("gh", args, { env: e });',
    ],
    ['spawnSync?.("gh", []);'],
    [
      'const env = process.env;\nconst run = ({ env }) => spawnSync("git", [], { env });\nrun({ env });',
    ],
    [
      'const env = process.env;\nconst run = ({ cwd = ".", env }) => spawnSync("git", [], { env });\nrun({ env });',
    ],
    [
      'import { env } from "node:process";\nconst run = ({ env }) => spawnSync("git", [], { env });\nrun({ env });',
    ],
    [
      'import { env } from "node:process";\nconst run = ({ cwd = ".", env }) => spawnSync("git", [], { env });\nrun({ env });',
    ],
    [
      'const env = process.env;\nexport function run([a, { env }]) { return spawnSync("git", [], { env }); }',
    ],
    [
      'const e = process.env;\nconst run = ({ env: e, child = { ...e } }) => spawnSync("git", [], { env: e });\nrun(o);',
    ],
    [
      'const o = { env: process.env };\nconst run = ({ cwd = ".", o }) => spawnSync("git", [], { env: o.env });\nrun({ o });',
    ],
    [
      'const o = { env: process.env };\nconst run = ({ o }) => spawnSync("git", [], { env: o.env });\nrun({ o });',
    ],
    [
      'const run = (env, { cwd = env.PWD }) => spawnSync("git", [], { env });\nrun(process.env, {});',
    ],
  ])("[RELEASE-006] the child environment check finds %j", (source) => {
    expect(childEnvProblems(source)).not.toEqual([]);
  });

  it.each([
    [
      'spawnSync("gh", args, { env: { PATH: process.env.PATH, HOME: process.env.HOME } });',
    ],
    [
      'spawnSync("gh", args, { cwd, env: { PATH: env.PATH }, encoding: "utf8" });',
    ],
    [
      'const child = { PATH: env.PATH, ...(env.X === undefined ? {} : { X: env.X }) };\nspawnSync("bun", args, { env: child });',
    ],
    [
      'function run(cmd, args, env) { return spawnSync(cmd, args, { env }); }\nrun("gh", args, { PATH: process.env.PATH });',
    ],
    ['spawnSync("tar", args, { env: { PATH: process.env.PATH ?? "" } });'],
    [
      'const env: { PATH: string } = { PATH: process.env.PATH ?? "" };\nspawnSync("git", args, { env });',
    ],
    [
      'const env = process.env;\nfunction run(env) { return spawnSync("gh", [], { env }); }\nrun({ PATH: env.PATH });',
    ],
    ['import { env } from "./other.mjs";\nspawnSync("gh", args, { env });'],
    [
      'const s = "spawnSync(x)"; // spawnSync("gh", args)\nRE.exec(text); f(process.env);',
    ],
    ['const p = process;\nspawnSync("gh", args, { env: { PATH: o.p.env } });'],
    [
      'function api(args, env) { return spawnSync("gh", args, { env: { PATH: env.PATH, ...ghEnv(env) } }); }\napi(args, process.env);',
    ],
    [
      'let e = process.env.PATH;\ne = "x";\nspawnSync("gh", args, { env: { PATH: e } });',
    ],
    [
      'const env = process.env;\nconst run = ({ a, ...env }) => spawnSync("gh", [], { env });',
    ],
    [
      'const env = process.env;\nfunction f(o) { const { ...env } = o; return spawnSync("gh", [], { env }); }',
    ],
    [
      'const env = process.env;\nfunction f(o) { const [a, ...env] = o; return spawnSync("gh", [], { env }); }',
    ],
    [
      'const env = process.env;\nfunction f(o) { const [a, ...[env]] = o; return spawnSync("gh", [], { env }); }',
    ],
    [
      'const env = process.env;\nconst o = { class: 1, b: { f: (env) => spawnSync("gh", [], { env }) } };',
    ],
    [
      'function e() { return { PATH: process.env.PATH }; }\nspawnSync("gh", [], { env: e() });',
    ],
    [
      'function e() { const f = () => { return process.env; }; return { PATH: "x" }; }\nspawnSync("gh", [], { env: e() });',
    ],
    [
      'import { networkEnv } from "./network-env.mjs";\nspawnSync("gh", [], { env: networkEnv() });',
    ],
    ['spawnSync("gh", [], { env: gitEnv(process.env.PATH) });'],
    ['const o = { env: { PATH: "x" } };\nspawnSync("gh", [], { env: o.env });'],
    [
      'const o = { run(env) { return spawnSync("gh", [], { env }); } };\no.run({ PATH: "x" });',
    ],
    [
      'class A {\n  run(env) { return spawnSync("gh", [], { env }); }\n  go() { return this.run({ PATH: process.env.PATH }); }\n}',
    ],
    [
      'class A {\n  #run(env) { return spawnSync("gh", [], { env }); }\n  go() { return this.#run({ PATH: "x" }); }\n}',
    ],
    [
      'class A {\n  #e() { return { PATH: "x" }; }\n  go() { return spawnSync("gh", [], { env: this.#e() }); }\n}',
    ],
    [
      'function e() { return { PATH: "x" }; }\nspawnSync("gh", [], { env: e?.() });',
    ],
    [
      'const o = { run(env) { return spawnSync("gh", [], { env }); } };\no.run?.({ PATH: "x" });',
    ],
    [
      'import { spawnSync as run } from "node:child_process";\nrun("gh", [], { env: { PATH: "x" } });',
    ],
    [
      'const e =\n  longName ??\n  { PATH: process.env.PATH };\nspawnSync("gh", args, { env: e });',
    ],
    [
      'let e = {};\ne =\n  { PATH: process.env.PATH };\nspawnSync("gh", args, { env: e });',
    ],
    [
      'const o = { env: {} };\no.env =\n  { PATH: process.env.PATH };\nspawnSync("gh", args, { env: o.env });',
    ],
    [
      'const e =\n  { PATH: "x" };\nconst f = process.env.PATH;\nspawnSync("gh", args, { env: e });',
    ],
    [
      'import { exec as run } from "node:child_process";\nRE.exec(text); o.run(); run("gh", { env: { PATH: "x" } });',
    ],
    [
      'const run = ({ env }) => spawnSync("git", [], { env });\nrun({ env: { PATH: "x" } });',
    ],
    [
      'import { env } from "node:process";\nclass B {\n  constructor(private env: X) {\n    spawnSync("git", [], { env });\n  }\n}\nnew B({ PATH: env.PATH });',
    ],
    [
      'function run(a, b) { run(b, a); return spawnSync("git", [], { env: a }); }\nrun({ PATH: "x" }, {});',
    ],
    [
      'const o = { env: process.env };\nconst run = (o) => spawnSync("git", [], { env: o.env });\nrun({ env: { PATH: "x" } });',
    ],
    [
      'const env = process.env;\nconst run = (env, { my_env }) => spawnSync("git", [], { env });\nrun({ PATH: "x" }, {});',
    ],
    [
      'const env = process.env;\nconst run = (env, { envs }) => spawnSync("git", [], { env });\nrun({ PATH: "x" }, {});',
    ],
  ])("[RELEASE-006] the child environment check accepts %j", (source) => {
    expect(childEnvProblems(source)).toEqual([]);
  });

  // buf-breaking.mjs's `buf` call inherits the whole environment: buf reads its own settings and runs git for the base ref.
  it.each(scripts)(
    "[RELEASE-006] scripts/%s gives every child process an environment built from names",
    (file) => {
      expect(childEnvProblems(read(`scripts/${file}`))).toEqual(
        file === "buf-breaking.mjs"
          ? ["spawnSync(…) without an env option"]
          : [],
      );
    },
  );

  it.each(WORKFLOWS)(
    "[RELEASE-006] %s takes its repository from the running repository",
    (file) => {
      const text = read(join(".github/workflows", file));
      expect(text).not.toMatch(/goodmustache/);
      const repos = [...text.matchAll(/^\s*GH_REPO:\s*(.+)$/gm)].map(
        (m) => m[1],
      );
      if (file === "publish.yml") expect(repos.length).toBeGreaterThan(0);
      for (const r of repos) expect(r).toBe("${{ github.repository }}");
    },
  );
});

describe("gitignore release output", () => {
  const check = (path: string) => {
    const dir = tempDir("ignore-");
    cpSync(join(root, ".gitignore"), join(dir, ".gitignore"));
    const git = (...args: string[]) =>
      spawnSync("git", args, { cwd: dir, encoding: "utf8", env: testEnv() });
    expect(git("init", "-q").status).toBe(0);
    return git("check-ignore", "--no-index", path);
  };

  it.each(["_site/index.html", "_out/version.json", "notes.md"])(
    "[RELEASE-004] ignores %s at the repo root",
    (path) => {
      expect(check(path)).toMatchObject({
        status: 0,
        stdout: `${path}\n`,
        stderr: "",
      });
    },
  );

  it.each(["a/_site/x", "a/_out/x", "a/notes.md"])(
    "[RELEASE-004] does not ignore the nested %s",
    (path) => {
      expect(check(path)).toMatchObject({ status: 1, stdout: "", stderr: "" });
    },
  );
});

describe("prune grace [RELEASE-004]", () => {
  it("[RELEASE-004] never prunes an asset younger than twice the deploy job's timeout", () => {
    // Kills changing the deploy job's timeout or the prune's cutoff without the other, which lets a build
    // that a running deploy listed be pruned under it.
    const publish = loadWorkflow("publish.yml");
    const prune = publish.jobs["publish-delta"].steps.find(
      (s) => s.name === "Prune old assets",
    )!;
    const cutoffs = [...prune.run!.matchAll(/\$now - (\d+)\)/g)].map((m) =>
      Number(m[1]),
    );
    expect(cutoffs).toEqual([
      2 * publish.jobs["deploy"]["timeout-minutes"]! * 60,
    ]);
  });
});
