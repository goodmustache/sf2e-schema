#!/usr/bin/env bun
// Decides when the delta channel is rebuilt (docs/specs/release.md).
//
//   delta.mjs plan --event <event> --head <sha>
//
// `plan` prints `build=true` or `build=false` on stdout; everything else goes to stderr. Push and
// workflow_dispatch always build without calling gh. Any other event reads the `delta` tag, the
// delta release's asset list and the current build's version file through `gh` (GH_REPO,
// GH_TOKEN); a 404 means missing (a missing repository too, which also builds), any other gh
// failure exits 1.
import { spawnSync } from "node:child_process";
import {
  checkRepository,
  errorForLog,
  escapeForLog,
  parseJson,
  parseOptions,
} from "./cli.mjs";
import { ghEnv } from "./network-env.mjs";
import { parseVersion } from "./release.mjs";

const SHA = /^[0-9a-f]{40}$/;
const ALWAYS = new Set(["push", "workflow_dispatch"]);

const isObject = (v) =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const ASSET =
  /^(site|version|sf2e-schema)-(?:([0-9a-f]{40})-)?(0|[1-9]\d*)-(0|[1-9]\d*)\.(tar\.gz|json)$/;
const KINDS = { site: "site", version: "version", "sf2e-schema": "bundle" };

function splitName(name) {
  if (typeof name !== "string")
    throw new Error(
      `an asset name must be a string, got ${escapeForLog(String(name))}`,
    );
  const m = ASSET.exec(name);
  if (!m) return undefined;
  const kind = KINDS[m[1]];
  if (m[5] !== (kind === "version" ? "json" : "tar.gz")) return undefined;
  if (m[2] === undefined && kind !== "site") return undefined;
  return { kind, sha: m[2], run: m[3], attempt: m[4] };
}

/**
 * Reads a build asset name: `site-<sha>-<run>-<attempt>.tar.gz`, `version-<sha>-<run>-<attempt>.json` or
 * `sf2e-schema-<sha>-<run>-<attempt>.tar.gz`, and a semver rebuild's `site-<run>-<attempt>.tar.gz` (no sha).
 * Run and attempt are decimal integers without leading zeros. Any other string is undefined, and a name that
 * isn't a string throws, as the workflow's jq does.
 */
export function parseAssetName(name) {
  const p = splitName(name);
  return (
    p && {
      kind: p.kind,
      sha: p.sha,
      run: Number(p.run),
      attempt: Number(p.attempt),
    }
  );
}

/** Run, then attempt, compared as integers of any size (a run id can exceed what a number holds exactly). */
function compareBuilds(a, b) {
  const [ar, aa, br, ba] = [a.run, a.attempt, b.run, b.attempt].map(BigInt);
  return ar !== br ? (ar > br ? 1 : -1) : aa === ba ? 0 : aa > ba ? 1 : -1;
}

/** Orders two build asset names by run, then attempt (negative when `a` is older). Both must parse. */
export function compareAssetNames(a, b) {
  return compareBuilds(splitName(a), splitName(b));
}

/**
 * Names of the assets that are uploaded; an asset with a null or no `state` counts as uploaded, as jq's
 * `.state == null` does in the workflow. An item that isn't an object throws, as it does in jq.
 */
export function uploadedNames(assets) {
  for (const a of assets)
    if (!isObject(a))
      throw new Error(
        `an asset must be an object, got ${escapeForLog(String(a))}`,
      );
  return assets
    .filter((a) => a.state == null || a.state === "uploaded")
    .map((a) => a.name);
}

/** The commit's current build: its complete build with the highest run, then attempt. Undefined when it has none. */
export function latestBuild(assetNames, commit) {
  const builds = new Map();
  for (const name of assetNames) {
    const p = splitName(name);
    if (!p || p.sha !== commit) continue;
    const id = `${p.run}-${p.attempt}`;
    const b = builds.get(id) ?? { run: p.run, attempt: p.attempt, id };
    b[p.kind] = name;
    builds.set(id, b);
  }
  const complete = [...builds.values()].filter(
    (b) => b.site && b.version && b.bundle,
  );
  const best = complete.sort((x, y) => compareBuilds(y, x))[0];
  return (
    best && {
      run: Number(best.run),
      attempt: Number(best.attempt),
      id: best.id,
      site: best.site,
      version: best.version,
      schema: best.bundle,
    }
  );
}

/** The parsed `version.json`, or undefined when it is missing or malformed. */
export function parseVersionInfo(text) {
  if (text === undefined) return undefined;
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(v)) return undefined;
  if (v.channel !== "delta" && v.channel !== "semver") return undefined;
  if (typeof v.version !== "string" || !parseVersion(v.version))
    return undefined;
  if (typeof v.commit !== "string" || !SHA.test(v.commit)) return undefined;
  if (!isObject(v.upstreams)) return undefined;
  for (const u of Object.values(v.upstreams)) {
    if (!isObject(u) || typeof u.repo !== "string" || typeof u.ref !== "string")
      return undefined;
    if (typeof u.commit !== "string" || !SHA.test(u.commit)) return undefined;
  }
  return {
    channel: v.channel,
    version: v.version,
    commit: v.commit,
    upstreams: v.upstreams,
  };
}

/** Whether delta must be rebuilt. `upstreams` maps each upstream name to its current commit. Throws on an unknown event. */
export function needsDelta({ event, head, deltaCommit, info, upstreams }) {
  if (ALWAYS.has(event)) return true;
  if (event !== "schedule")
    throw new Error(`unknown event ${escapeForLog(String(event))}`);
  if (deltaCommit === undefined || deltaCommit !== head) return true;
  if (!info || info.commit !== deltaCommit) return true;
  return Object.entries(upstreams).some(
    ([name, commit]) => info.upstreams[name]?.commit !== commit,
  );
}

/** Runs `gh api` with only `PATH`, `HOME`, `GH_REPO`, `GH_TOKEN` and, when set, the proxy, CA, host and enterprise token variables gh reads, from `env` (RELEASE-006). Returns stdout, or undefined on HTTP 404. Throws on any other failure. */
export function api(args, env) {
  const r = spawnSync("gh", ["api", ...args], {
    env: {
      PATH: env.PATH,
      HOME: env.HOME,
      GH_REPO: env.GH_REPO,
      GH_TOKEN: env.GH_TOKEN,
      ...ghEnv(env),
    },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw new Error(`gh failed: ${escapeForLog(r.error.message)}`);
  if (r.status === 0) return r.stdout;
  const stderr = r.stderr.trim();
  if (/\(HTTP 404\)/.test(stderr)) return undefined;
  throw new Error(
    `gh api ${escapeForLog(args[0])} failed (exit ${r.status}): ${escapeForLog(stderr)}`,
  );
}

function apiJson(path, env) {
  const out = api([path], env);
  return out === undefined
    ? undefined
    : parseJson(out, `gh api ${escapeForLog(path)} output`);
}

const MAX_TAG_DEPTH = 5;

/** An object of a `git/ref` or `git/tags` answer, with a 40-hex sha and a type of commit or tag. */
function gitObject(object) {
  const type = object?.type;
  if (type !== "commit" && type !== "tag")
    throw new Error(
      `the delta tag's object must be a commit or a tag, got ${escapeForLog(String(type))}`,
    );
  if (typeof object.sha !== "string" || !SHA.test(object.sha)) {
    throw new Error(
      `the delta tag's object must have a 40-hex sha, got ${escapeForLog(String(object.sha))}`,
    );
  }
  return object;
}

/**
 * Commit the `delta` tag points at, peeling at most 5 nested annotated tags, or undefined when the tag is
 * absent. An answer without a commit or tag object, a missing tag object or a deeper nest throws, as it
 * does in the workflow. `gh` runs with `env`.
 */
export function deltaCommit(repo, env) {
  checkRepository(repo);
  const answer = apiJson(`repos/${repo}/git/ref/tags/delta`, env);
  if (answer === undefined) return undefined;
  let ref = gitObject(answer?.object);
  for (let depth = 0; ref.type === "tag"; depth++) {
    if (depth === MAX_TAG_DEPTH)
      throw new Error(
        `the delta tag is an annotated tag nested more than ${MAX_TAG_DEPTH} levels`,
      );
    const path = `repos/${repo}/git/tags/${ref.sha}`;
    const object = apiJson(path, env);
    if (object === undefined)
      throw new Error(`gh api ${escapeForLog(path)} found no tag object`);
    ref = gitObject(object?.object);
  }
  return ref.sha;
}

/** A gh id that goes into an API path: a positive integer. */
function checkId(id, what) {
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new Error(
      `${what} must be a positive integer, got ${escapeForLog(String(id))}`,
    );
  return id;
}

/**
 * Text of the version file of `head`'s current build on the `delta` release, or undefined when the
 * release, a complete build or the file is absent. `gh` runs with `env`.
 */
function versionText(repo, head, env) {
  const release = apiJson(`repos/${repo}/releases/tags/delta`, env);
  if (release === undefined) return undefined;
  if (!isObject(release))
    throw new Error(
      `the delta release must be an object, got ${escapeForLog(JSON.stringify(release))}`,
    );
  const listed = api(
    [
      `repos/${repo}/releases/${checkId(release.id, "the delta release id")}/assets?per_page=100`,
      "--paginate",
      "--slurp",
    ],
    env,
  );
  const assets = (
    listed === undefined ? [] : parseJson(listed, "the asset listing")
  ).flat();
  const build = latestBuild(uploadedNames(assets), head);
  if (!build) return undefined;
  const id = checkId(
    assets.find((a) => a.name === build.version)?.id,
    "the version asset id",
  );
  return api(
    [
      `repos/${repo}/releases/assets/${id}`,
      "-H",
      "Accept: application/octet-stream",
    ],
    env,
  );
}

/** What a scheduled run needs from GitHub: the `delta` tag's commit and, when it is the head, its version info. */
function scheduleFacts(head) {
  const repo = process.env.GH_REPO;
  if (!repo) throw new Error("GH_REPO is not set");
  checkRepository(repo);
  // A 404 anywhere, a missing repository included, reads as missing and so builds.
  const commit = deltaCommit(repo, process.env);
  const info =
    commit === head
      ? parseVersionInfo(versionText(repo, head, process.env))
      : undefined;
  return { deltaCommit: commit, info };
}

function main(args) {
  const [command, ...rest] = args;
  if (command !== "plan")
    throw new Error("usage: delta.mjs plan --event <event> --head <sha>");
  const opts = parseOptions(rest, { required: ["--event", "--head"] });
  const event = opts["--event"];
  const head = opts["--head"];
  if (!SHA.test(head))
    throw new Error(
      `--head must be 40 hex characters, got ${escapeForLog(head)}`,
    );
  // This repository has no upstreams, so none is passed. Only a scheduled run asks GitHub; needsDelta rejects other events.
  const facts = event === "schedule" ? scheduleFacts(head) : {};
  const build = needsDelta({ event, head, ...facts, upstreams: {} });
  process.stdout.write(`build=${build}\n`);
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`delta: ${errorForLog(e)}`);
    process.exit(1);
  }
}
