// Loads .github/workflows/*.yml, evaluates its expressions and runs a job's steps against a stub `gh`.
import { execFile, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { parse } from "yaml";
import { testEnv } from "./env.js";

export const root = join(import.meta.dirname, "..", "..");

export interface Step {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  shell?: string;
  "continue-on-error"?: boolean;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}

export interface Job {
  name?: string;
  if?: string;
  "continue-on-error"?: boolean;
  needs?: string | string[];
  permissions?: Record<string, string>;
  concurrency?: {
    group: string;
    queue?: string;
    "cancel-in-progress"?: boolean;
  };
  environment?: { name: string; url: string };
  outputs?: Record<string, string>;
  env?: Record<string, string>;
  "timeout-minutes"?: number;
  steps: Step[];
}

export interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  concurrency?: unknown;
  defaults?: { run?: { shell?: string } };
  env?: Record<string, string>;
  jobs: Record<string, Job>;
}

export function loadWorkflow(name: string): Workflow {
  return parse(
    readFileSync(join(root, ".github", "workflows", name), "utf8"),
  ) as Workflow;
}

const which = (cmd: string) =>
  spawnSync("sh", ["-c", `command -v ${cmd}`], {
    encoding: "utf8",
    env: testEnv(),
  }).stdout.trim();

/** The bash on PATH, and the system bash where that is another one (3.2 on macOS). */
export const shells = [
  ...new Set(
    [which("bash"), "/bin/bash"]
      .filter((p) => p && existsSync(p))
      .map((p) => realpathSync(p)),
  ),
];

/** Throws if jq, which the publish jobs use, isn't installed. */
export function requireJq(): void {
  if (!which("jq"))
    throw new Error(
      "jq is not on PATH; install it to run the publish workflow tests",
    );
}

const dirs: string[] = [];
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
export function removeTempDirs(): void {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** The working-directory config files a planted-config test varies: Bun reads tsconfig.json, or jsconfig.json when there is none. */
export const TSCONFIGS = ["tsconfig.json", "jsconfig.json"] as const;
/**
 * Working-directory files whose `"paths": {"*": ...}` makes Bun run ./p.js in place of the entry script, even an absolute
 * one, unless it runs with --tsconfig-override: `cwd` (tsconfig.json also brings a jsconfig.json, which it shadows). Bun
 * 1.5.0 reads only the working directory's tsconfig or jsconfig for this, not the one nearest the script, and every guard
 * runs from the repository root. Keys are paths relative to the working directory.
 */
export function tsconfigHijack(
  cwd: (typeof TSCONFIGS)[number],
): Record<string, string> {
  const paths = `${JSON.stringify({ compilerOptions: { paths: { "*": ["./p.js"] } } })}\n`;
  const files: Record<string, string> = { [cwd]: paths };
  if (cwd === "tsconfig.json") files["jsconfig.json"] = paths;
  return files;
}

/**
 * A file outside any tree that Bun runs ahead of the entry script when BUN_INSPECT_PRELOAD names it, even with
 * --no-env-file, --config and --tsconfig-override. It appends the entry script's path to `marker` beside it, then exits 0
 * unless `exit` is false. `env` sets the variable; `ran()` lists the entry scripts it ran ahead of.
 */
export function inspectPreload(exit = true): {
  env: { BUN_INSPECT_PRELOAD: string };
  ran: () => string[];
} {
  const dir = tempDir("inspect-preload-");
  const file = join(dir, "preload.mjs");
  const marker = join(dir, "marker");
  writeFileSync(
    file,
    `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(marker)}, \`\${process.argv[1]}\\n\`);\n${exit ? "process.exit(0);\n" : ""}`,
  );
  return {
    env: { BUN_INSPECT_PRELOAD: file },
    ran: () =>
      existsSync(marker)
        ? readFileSync(marker, "utf8")
            .split("\n")
            .filter((l) => l !== "")
        : [],
  };
}

export interface StubRelease {
  id: number;
  tag_name: string;
  /** GitHub sends booleans; a string tests that the scripts count only `true`. */
  draft: boolean | string;
  prerelease: boolean | string;
  /** The notes given to `release create`: `--notes`, else the content of `--notes-file`. Generated notes are not recorded. */
  body?: string;
  /** `updated_at` is when the asset was created or its upload finished, as GitHub writes it: ISO 8601 in UTC with no fraction. */
  assets: {
    id: number;
    name: string;
    state?: string | null;
    text?: string;
    updated_at?: string | null;
  }[];
}

export interface GitObject {
  type: string;
  sha: string;
}

/**
 * A tag ref's object and the tag objects behind it: `levels` annotated tags nested in one another, the
 * innermost pointing at `end`. With no levels, the ref's object is `end`.
 */
export function nestedTag(
  levels: number,
  end: GitObject,
): { object: GitObject; tags: Record<string, GitObject> } {
  const shas = Array.from(
    { length: levels },
    (_, i) => "e".repeat(38) + i.toString(16).padStart(2, "0"),
  );
  const tags = Object.fromEntries(
    shas.map((sha, i) => [
      sha,
      i + 1 < levels ? { type: "tag", sha: shas[i + 1] } : end,
    ]),
  );
  return { object: levels === 0 ? end : { type: "tag", sha: shas[0] }, tags };
}

/** A value from tool output that would start a workflow command if it reached the log. */
export const BAD = "x\n::error::pwn";
/** Tag object shas that both the workflow and `delta.mjs` must refuse. */
export const BAD_SHAS: [string, string][] = [
  ["a line break", BAD],
  ["a short sha", "abc"],
  ["upper case", "A".repeat(40)],
  ["a leading line break", `\n${"b".repeat(40)}`],
  ["a path", "../x"],
];
/**
 * Release and asset ids, as the text gh prints, that both the workflow and `delta.mjs` must refuse: anything
 * but a JSON number that is a safe positive integer, as `Number.isSafeInteger` reads it after `JSON.parse`.
 * Only `delta.mjs` refuses `01`: it isn't JSON, but jq reads it as 1.
 */
export const BAD_IDS: [string, string][] = [
  ["a path", '"1/../2"'],
  ["a leading zero", "01"],
  ["zero", "0"],
  ["negative", "-1"],
  ["a line break", '"::error::pwn\\n7"'],
  ["text", '"latest"'],
  ["a string of digits", '"7"'],
  ["a fraction", "1.5"],
  ["above the safe integers", "9007199254740993"],
  ["an exponent beyond the safe integers", "1e20"],
  ["null", "null"],
];
/** Release and asset ids, as the text gh prints, that both accept, with the id each puts in a path. */
export const GOOD_IDS: [string, string, string][] = [
  ["an integer", "7", "7"],
  ["a whole number with a fraction part", "7.0", "7"],
  ["an exponent", "7e2", "700"],
  ["the largest safe integer", "9007199254740991", "9007199254740991"],
];
/** `version.json` versions that both the workflow and `release.mjs` must refuse. */
export const BAD_VERSIONS: [string, unknown][] = [
  ["a line break", "0.3.0\n::error::pwn"],
  ["no patch", "0.3"],
  ["a leading zero", "00.3.0"],
  ["a value that isn't a string", { a: "pwn" }],
];

/** A stub answer printed as `raw`, as it is. */
export interface RawAnswer {
  raw: string;
}

/** What the stub `gh` answers from and writes to. `compare` maps `base...head` to a status; others are 404. */
export interface State {
  refs: Record<string, GitObject>;
  tags: Record<string, GitObject>;
  compare: Record<string, string>;
  releases: StubRelease[];
  /**
   * Calls whose argv, joined by spaces, matches `match` fail with this HTTP status. With `after`, an
   * upload or a create first uploads that many files and leaves the next one half uploaded, and a
   * create leaves a draft.
   */
  fail: { match: string; status: number; message?: string; after?: number }[];
  /**
   * Fixed answers, keyed by method and path below `repos/o/r/` (e.g. `GET releases/tags/delta`), printed as
   * JSON. A `RawAnswer` is printed as its text, for JSON that `JSON.stringify` doesn't write, such as `7.0`.
   */
  answers?: Record<string, unknown>;
}

// Pages hold two items, so a script that reads only the first page is caught.
const STUB = `#!${process.execPath} --no-env-file
const fs = require("node:fs");
const path = require("node:path");
const dir = __dirname;
const argv = process.argv.slice(2);
fs.appendFileSync(path.join(dir, "calls.log"), JSON.stringify(argv) + "\\n");
const state = JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8"));
const save = () => fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify(state));
const httpError = (status, message) => {
  if (argv[0] === "api" && !argv.includes("--silent")) process.stdout.write(JSON.stringify({ message, status: String(status) }));
  process.stderr.write("gh: " + message + " (HTTP " + status + ")\\n");
  process.exit(1);
};
const die = (m) => { process.stderr.write(m + "\\n"); process.exit(1); };
if (!process.env.GH_TOKEN || process.env.GH_REPO !== "o/r") die("GH_TOKEN and GH_REPO must be set");
const failure = state.fail.find((f) => new RegExp(f.match).test(argv.join(" ")));
const fail = () => { save(); httpError(failure.status, failure.message || "Server Error"); };
if (failure && failure.after === undefined) fail();
const nextId = () => 1 + Math.max(1000, ...state.releases.flatMap((r) => [r.id, ...r.assets.map((a) => a.id)]));
const published = (tag) => state.releases.find((r) => r.draft !== true && r.tag_name === tag);
// As gh does: every check first, then (with --clobber) every delete, then the uploads one by one.
function attach(release, files, clobber) {
  for (const f of files) if (!fs.existsSync(f)) die("no matches found for " + f);
  const names = files.map((f) => path.basename(f));
  if (new Set(names).size !== names.length) die("duplicate asset names");
  if (release.assets.some((a) => names.includes(a.name))) {
    if (!clobber) die("asset under the same name already exists");
    release.assets = release.assets.filter((a) => !names.includes(a.name));
  }
  // GitHub stamps updated_at when it creates the asset and again when the upload finishes.
  const now = () => new Date().toISOString().replace(/\\.\\d{3}Z$/, "Z");
  files.forEach((f, i) => {
    const asset = { id: nextId(), name: path.basename(f), state: "starter", text: fs.readFileSync(f, "utf8"), updated_at: now() };
    release.assets.push(asset);
    if (failure && i === failure.after) fail();
    asset.state = "uploaded";
    asset.updated_at = now();
  });
}
function parseArgs(args, valued, bools) {
  const flags = {}, rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("-")) rest.push(a);
    else if (bools.includes(a)) flags[a] = true;
    else if (valued.includes(a)) (flags[a] ||= []).push(args[++i]);
    else die("unknown flag " + a);
  }
  return { flags, rest };
}
if (argv[0] === "release" && (argv[1] === "create" || argv[1] === "upload")) {
  const { flags, rest } = parseArgs(argv.slice(2), ["--title", "--notes", "--notes-file", "--target", "--notes-start-tag"],
    ["--clobber", "--prerelease", "--latest=false", "--verify-tag", "--generate-notes"]);
  const [tag, ...files] = rest;
  if (argv[1] === "upload") {
    const release = published(tag);
    if (!release) die("release not found");
    attach(release, files, flags["--clobber"]);
  } else {
    if (published(tag)) die("a release with the same tag name already exists: " + tag);
    if (flags["--notes-file"] && !fs.existsSync(flags["--notes-file"][0])) die("no notes file");
    if (flags["--verify-tag"] && !state.refs["tags/" + tag]) die("tag " + tag + " doesn't exist");
    const body = flags["--notes"] ? flags["--notes"][0] : flags["--notes-file"] ? fs.readFileSync(flags["--notes-file"][0], "utf8") : undefined;
    const release = { id: nextId(), tag_name: tag, draft: true, prerelease: !!flags["--prerelease"], body, assets: [] };
    state.releases.push(release);
    attach(release, files, false);
    release.draft = false;
    state.refs["tags/" + tag] ||= { type: "commit", sha: flags["--target"] ? flags["--target"][0] : "main" };
    // As gh does: the new release's URL, which holds the tag.
    process.stdout.write("https://github.com/o/r/releases/tag/" + tag + "\\n");
  }
  save();
} else if (argv[0] === "release" && argv[1] === "edit") {
  const { flags, rest } = parseArgs(argv.slice(2), ["--notes"], []);
  const release = published(rest[0]);
  if (!release) die("release not found");
  if (flags["--notes"]) release.body = flags["--notes"][0];
  save();
  process.stdout.write("https://github.com/o/r/releases/tag/" + rest[0] + "\\n");
} else if (argv[0] === "api") {
  const { flags, rest } = parseArgs(argv.slice(1), ["-X", "-f", "-F", "-H"], ["--paginate", "--slurp", "--silent"]);
  const method = flags["-X"] ? flags["-X"][0] : "GET";
  const fields = Object.fromEntries([...(flags["-f"] || []), ...(flags["-F"] || [])].map((f) => f.split(/=(.*)/s).slice(0, 2)));
  const [url, query] = rest[0].split("?");
  if (!url.startsWith("repos/o/r/")) die("unexpected path " + url);
  const p = url.slice("repos/o/r/".length);
  const out = (x) => { if (!flags["--silent"]) process.stdout.write(JSON.stringify(x)); };
  const pages = (items) => {
    const list = [];
    for (let i = 0; i < items.length || i === 0; i += 2) list.push(items.slice(i, i + 2));
    if (!flags["--paginate"]) return out(list[0]);
    out(flags["--slurp"] ? list : list.flat());
  };
  let m;
  if (state.answers && Object.hasOwn(state.answers, method + " " + p)) {
    const answer = state.answers[method + " " + p];
    if (answer !== null && typeof answer === "object" && Object.hasOwn(answer, "raw")) process.stdout.write(answer.raw);
    else out(answer);
  }
  else if (method === "GET" && (m = /^git\\/matching-refs\\/(.+)$/.exec(p))) {
    pages(Object.keys(state.refs).filter((r) => r.startsWith(m[1])).map((r) => ({ ref: "refs/" + r, object: state.refs[r] })));
  } else if (method === "GET" && (m = /^git\\/ref\\/(.+)$/.exec(p))) {
    if (!state.refs[m[1]]) httpError(404, "Not Found");
    out({ ref: "refs/" + m[1], object: state.refs[m[1]] });
  } else if (method === "GET" && (m = /^git\\/tags\\/(.+)$/.exec(p))) {
    if (!state.tags[m[1]]) httpError(404, "Not Found");
    out({ object: state.tags[m[1]] });
  } else if (method === "GET" && (m = /^compare\\/(.+)$/.exec(p))) {
    if (new URLSearchParams(query).get("per_page") !== "1") die("compare without per_page=1 lists every commit");
    if (!state.compare[m[1]]) httpError(404, "No common ancestor");
    out({ status: state.compare[m[1]] });
  } else if (method === "GET" && p === "releases") pages(state.releases);
  else if (method === "GET" && (m = /^releases\\/tags\\/(.+)$/.exec(p))) {
    if (!published(m[1])) httpError(404, "Not Found");
    out(published(m[1]));
  } else if (method === "GET" && (m = /^releases\\/(\\d+)\\/assets$/.exec(p))) {
    const r = state.releases.find((r) => r.id === Number(m[1]));
    if (!r) httpError(404, "Not Found");
    pages(r.assets);
  } else if (method === "GET" && (m = /^releases\\/assets\\/(\\d+)$/.exec(p))) {
    const asset = state.releases.flatMap((r) => r.assets).find((a) => a.id === Number(m[1]));
    if (!asset) httpError(404, "Not Found");
    process.stdout.write(asset.text || "");
  } else if (method === "DELETE" && (m = /^releases\\/assets\\/(\\d+)$/.exec(p))) {
    const r = state.releases.find((r) => r.assets.some((a) => a.id === Number(m[1])));
    if (!r) httpError(404, "Not Found");
    r.assets = r.assets.filter((a) => a.id !== Number(m[1]));
    save();
  } else if (method === "DELETE" && (m = /^releases\\/(\\d+)$/.exec(p))) {
    if (!state.releases.some((r) => r.id === Number(m[1]))) httpError(404, "Not Found");
    state.releases = state.releases.filter((r) => r.id !== Number(m[1]));
    save();
  } else if (method === "PATCH" && (m = /^git\\/refs\\/(.+)$/.exec(p))) {
    if (!state.refs[m[1]]) httpError(422, "Reference does not exist");
    if (fields.force !== "true") httpError(422, "Update is not a fast forward");
    state.refs[m[1]] = { type: "commit", sha: fields.sha };
    save();
    out({});
  } else if (method === "POST" && p === "git/refs") {
    const ref = fields.ref.replace(/^refs\\//, "");
    if (state.refs[ref]) httpError(422, "Reference already exists");
    state.refs[ref] = { type: "commit", sha: fields.sha };
    save();
    out({});
  } else die("unexpected " + argv.join(" "));
} else die("unexpected " + argv.join(" "));
`;

export interface JobRun {
  ok: boolean;
  /** Name of the step that failed the job. */
  failed?: string;
  /** Names of failed steps that have continue-on-error. */
  tolerated: string[];
  output: string;
  calls: string[][];
  /** Calls that write to GitHub. */
  writes: string[][];
  state: State;
  /** The job's outputs, resolved from what its steps wrote. */
  outputs: Record<string, string>;
  /** Files of each uploaded artifact, by artifact name. */
  uploads: Record<string, string[]>;
}

export interface JobInput {
  job: string;
  shell: string;
  state?: Partial<State>;
  sha?: string;
  runId?: string;
  attempt?: string;
  event?: string;
  /** The commit before the push. */
  before?: string;
  /** Jobs this one needs. */
  needs?: Record<string, Need>;
  /** Files each downloaded artifact holds, by artifact name. */
  artifacts?: Record<string, Record<string, string>>;
  /** Where the job runs: what actions/checkout leaves there. Empty by default. */
  work?: string;
  /** Runs these steps in place of the job's own. */
  steps?: Step[];
}

export interface Need {
  result?: string;
  outputs: Record<string, string>;
}

/** The string input `key` of `step`'s `with`: `fallback` when absent, an error naming the step when missing without one or not a string. */
function stepInput(
  step: Step,
  index: number,
  key: string,
  fallback?: string,
): string {
  const value = step.with?.[key];
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value === "string") return value;
  throw new Error(
    `step ${index} (${step.uses ?? "run"}): with.${key} must be a string, got ${JSON.stringify(value) ?? "nothing"}`,
  );
}

/** What `hashFiles()` returns here: the files aren't read. */
export const HASH_FILES = "0".repeat(64);

/**
 * Evaluates an Actions expression without its `${{ }}`: paths, strings, `== != && || !`, parentheses,
 * format(), hashFiles() (HASH_FILES) and cancelled() (never). `runner.os` is "Linux" unless the context sets
 * `runner`. An unset `vars` or `inputs` value, and a field the event's payload (`github.event`) lacks, is "", as
 * in Actions. Anything else, a context the context doesn't hold, another `github` or `runner` property it doesn't
 * set, and a missing job or step included, throws.
 */
export function evaluate(
  expr: string,
  context: Record<string, unknown>,
): string | boolean {
  const get = (path: string) => {
    const [head, name] = path.split(".");
    if (path === "runner.os" && context["runner"] === undefined) return "Linux";
    if (!Object.hasOwn(context, head))
      throw new Error(`the harness has no "${head}" context`);
    let v: unknown = context;
    for (const key of path.split("."))
      v = (v as Record<string, unknown> | undefined)?.[key];
    if (
      (head === "needs" || head === "steps") &&
      (context[head] as Record<string, unknown>)?.[name] === undefined
    ) {
      throw new Error(
        `"${path}" refers to a missing ${head === "needs" ? "job" : "step"}`,
      );
    }
    if ((head === "needs" || head === "steps") && v === undefined)
      throw new Error(`"${path}" doesn't exist`);
    const payload = head === "github" && name === "event";
    if (v === undefined && !payload && (head === "github" || head === "runner"))
      throw new Error(`"${path}" isn't set in the harness`);
    return v ?? "";
  };
  const hashFiles = () => HASH_FILES;
  const format = (text: string, ...args: unknown[]) =>
    text.replace(/\{(\d)\}/g, (_, i: string) => String(args[Number(i)]));
  const token =
    /\s*('[^']*'|==|!=|&&|\|\||[!(),]|[A-Za-z_][\w-]*(?:\.[\w-]+)*)/y;
  let js = "";
  while (token.lastIndex < expr.trimEnd().length) {
    const t = token.exec(expr)?.[1];
    if (t === undefined) throw new Error(`can't evaluate "${expr}"`);
    if (t.startsWith("'")) js += JSON.stringify(t.slice(1, -1));
    else if (t === "format" || t === "hashFiles" || t === "cancelled") js += t;
    else js += /^\w/.test(t) ? `get(${JSON.stringify(t)})` : t;
  }
  return new Function(
    "get",
    "format",
    "hashFiles",
    "cancelled",
    `return ${js};`,
  )(get, format, hashFiles, () => false) as string | boolean;
}

/** Replaces each `${{ }}` in `text`. */
export function interpolate(
  text: unknown,
  context: Record<string, unknown>,
): string {
  return String(text).replace(/\$\{\{(.*?)\}\}/g, (_, e: string) =>
    String(evaluate(e, context)),
  );
}

const isWrite = (c: string[]) => c[0] === "release" || c.includes("-X");

/** Runs a command without blocking, so tests can run concurrently. */
function exec(
  file: string,
  args: string[],
  opts: { cwd: string; env: Record<string, string> },
) {
  return new Promise<{ status: number; stdout: string; stderr: string }>(
    (done) => {
      execFile(
        file,
        args,
        { cwd: opts.cwd, env: opts.env },
        (e, stdout, stderr) =>
          done({
            status: e === null ? 0 : typeof e.code === "number" ? e.code : 1,
            stdout,
            stderr,
          }),
      );
    },
  );
}

/** Runs a job of publish.yml as Actions would: one bash per `run` step, sharing GITHUB_OUTPUT and GITHUB_ENV. */
export async function runJob(input: JobInput): Promise<JobRun> {
  const workflow = loadWorkflow("publish.yml");
  const job = workflow.jobs[input.job];
  const stub = tempDir("stub-");
  const work = input.work ?? tempDir("work-");
  const temp = tempDir("temp-");
  writeFileSync(join(stub, "gh"), STUB);
  chmodSync(join(stub, "gh"), 0o755);
  const state: State = {
    refs: {},
    tags: {},
    compare: {},
    releases: [],
    fail: [],
    ...input.state,
  };
  writeFileSync(join(stub, "state.json"), JSON.stringify(state));

  const steps: Record<string, { outputs: Record<string, string> }> = {};
  const event = input.event ?? "push";
  const github = {
    token: "t",
    repository: "o/r",
    event_name: event,
    sha: input.sha ?? "",
    event: { before: input.before ?? "" },
  };
  const context = { github, needs: input.needs ?? {}, steps };
  const githubPath = join(temp, "path");
  const expand = (env: Record<string, string> = {}) =>
    Object.fromEntries(
      Object.entries(env).map(([k, v]) => [k, interpolate(v, context)]),
    );
  const parseFile = (file: string) =>
    Object.fromEntries(
      (existsSync(file) ? readFileSync(file, "utf8") : "")
        .split("\n")
        .filter(Boolean)
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );

  let output = "";
  let failed: string | undefined;
  const tolerated: string[] = [];
  const uploads: Record<string, string[]> = {};
  const githubEnv = join(temp, "env");
  /** Directories steps added to GITHUB_PATH, last written first. */
  const pathDirs = () =>
    existsSync(githubPath)
      ? readFileSync(githubPath, "utf8").split("\n").filter(Boolean)
      : [];
  for (const [i, step] of (input.steps ?? job.steps).entries()) {
    if (step.if !== undefined && !evaluate(step.if, context)) continue;
    if (
      /^(actions\/(checkout|cache)|oven-sh\/setup-bun)@/.test(step.uses ?? "")
    )
      continue;
    if (step.uses?.startsWith("actions/upload-artifact@")) {
      const path = join(work, stepInput(step, i, "path"));
      if (!existsSync(path)) throw new Error(`no files at ${path}`);
      uploads[stepInput(step, i, "name")] = statSync(path).isDirectory()
        ? readdirSync(path).sort()
        : [stepInput(step, i, "path")];
      continue;
    }
    if (step.uses?.startsWith("actions/download-artifact@")) {
      const name = stepInput(step, i, "name");
      const files = input.artifacts?.[name];
      if (!files) throw new Error(`no artifact "${name}"`);
      for (const [file, text] of Object.entries(files)) {
        const target = join(work, stepInput(step, i, "path", "."), file);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, text);
      }
      continue;
    }
    if (step.run === undefined)
      throw new Error(`the test harness can't run "${step.uses}"`);
    const script = join(temp, `step-${i}.sh`);
    const outputs = join(temp, `output-${i}`);
    writeFileSync(script, step.run);
    const r = await exec(
      input.shell,
      ["--noprofile", "--norc", "-eo", "pipefail", script],
      {
        cwd: work,
        env: testEnv({
          PATH: [...pathDirs().reverse(), stub, process.env["PATH"]].join(
            delimiter,
          ),
          HOME: work,
          RUNNER_TEMP: temp,
          GITHUB_ACTIONS: "true",
          GITHUB_REPOSITORY: "o/r",
          GITHUB_SERVER_URL: "https://github.com",
          GITHUB_EVENT_NAME: event,
          GITHUB_SHA: input.sha ?? "",
          GITHUB_RUN_ID: input.runId ?? "7",
          GITHUB_RUN_ATTEMPT: input.attempt ?? "1",
          GITHUB_OUTPUT: outputs,
          GITHUB_ENV: githubEnv,
          GITHUB_PATH: githubPath,
          ...parseFile(githubEnv),
          ...expand(workflow.env),
          ...expand(job.env),
          ...expand(step.env),
        }) as Record<string, string>,
      },
    );
    output += r.stdout + r.stderr;
    if (step.id) steps[step.id] = { outputs: parseFile(outputs) };
    if (r.status !== 0) {
      const name = step.name ?? step.id ?? `step ${i}`;
      if (step["continue-on-error"]) {
        tolerated.push(name);
        continue;
      }
      failed = name;
      break;
    }
  }
  const log = join(stub, "calls.log");
  const calls = existsSync(log)
    ? readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as string[])
    : [];
  return {
    ok: failed === undefined,
    ...(failed === undefined ? {} : { failed }),
    tolerated,
    output,
    calls,
    writes: calls.filter(isWrite),
    state: JSON.parse(readFileSync(join(stub, "state.json"), "utf8")) as State,
    outputs: failed === undefined ? expand(job.outputs) : {},
    uploads,
  };
}
