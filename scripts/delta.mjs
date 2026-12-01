#!/usr/bin/env node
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
import { parseOptions } from "./cli.mjs";
import { parseVersion } from "./release.mjs";

const SHA = /^[0-9a-f]{40}$/;
const ALWAYS = new Set(["push", "workflow_dispatch"]);

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

const ASSET = /^(site|version|sf2e-schema)-(?:([0-9a-f]{40})-)?(0|[1-9]\d*)-(0|[1-9]\d*)\.(tar\.gz|json)$/;
const KINDS = { site: "site", version: "version", "sf2e-schema": "bundle" };

function splitName(name) {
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
 * Run and attempt are decimal integers without leading zeros. Anything else is undefined.
 */
export function parseAssetName(name) {
  const p = splitName(name);
  return p && { kind: p.kind, sha: p.sha, run: Number(p.run), attempt: Number(p.attempt) };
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

/** Names of the assets that are uploaded; an asset without a `state` counts as uploaded. */
export function uploadedNames(assets) {
  return assets.filter((a) => a.state === undefined || a.state === "uploaded").map((a) => a.name);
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
  const complete = [...builds.values()].filter((b) => b.site && b.version && b.bundle);
  const best = complete.sort((x, y) => compareBuilds(y, x))[0];
  return best && { run: Number(best.run), attempt: Number(best.attempt), id: best.id, site: best.site, version: best.version, schema: best.bundle };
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
  if (typeof v.version !== "string" || !parseVersion(v.version)) return undefined;
  if (typeof v.commit !== "string" || !SHA.test(v.commit)) return undefined;
  if (!isObject(v.upstreams)) return undefined;
  for (const u of Object.values(v.upstreams)) {
    if (!isObject(u) || typeof u.repo !== "string" || typeof u.ref !== "string") return undefined;
    if (typeof u.commit !== "string" || !SHA.test(u.commit)) return undefined;
  }
  return { channel: v.channel, version: v.version, commit: v.commit, upstreams: v.upstreams };
}

/** Whether delta must be rebuilt. `upstreams` maps each upstream name to its current commit. Throws on an unknown event. */
export function needsDelta({ event, head, deltaCommit, info, upstreams }) {
  if (ALWAYS.has(event)) return true;
  if (event !== "schedule") throw new Error(`unknown event "${event}"`);
  if (deltaCommit === undefined || deltaCommit !== head) return true;
  if (!info || info.commit !== deltaCommit) return true;
  return Object.entries(upstreams).some(([name, commit]) => info.upstreams[name]?.commit !== commit);
}

/** Runs `gh api`. Returns stdout, or undefined on HTTP 404. Throws on any other failure. */
export function api(args) {
  const r = spawnSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`gh failed: ${r.error.message}`);
  if (r.status === 0) return r.stdout;
  const stderr = r.stderr.trim();
  if (/\(HTTP 404\)/.test(stderr)) return undefined;
  throw new Error(`gh api ${args[0]} failed (exit ${r.status}): ${stderr}`);
}

function apiJson(path) {
  const out = api([path]);
  return out === undefined ? undefined : JSON.parse(out);
}

/** Commit the `delta` tag points at, peeling annotated tags, or undefined when the tag is absent. */
export function deltaCommit(repo) {
  let ref = apiJson(`repos/${repo}/git/ref/tags/delta`)?.object;
  while (ref?.type === "tag") ref = apiJson(`repos/${repo}/git/tags/${ref.sha}`)?.object;
  return ref?.sha;
}

/**
 * Text of the version file of `head`'s current build on the `delta` release, or undefined when the
 * release, a complete build or the file is absent.
 */
function versionText(repo, head) {
  const release = apiJson(`repos/${repo}/releases/tags/delta`);
  if (!release) return undefined;
  const listed = api([`repos/${repo}/releases/${release.id}/assets?per_page=100`, "--paginate", "--slurp"]);
  const assets = (listed === undefined ? [] : JSON.parse(listed)).flat();
  const build = latestBuild(uploadedNames(assets), head);
  if (!build) return undefined;
  const id = assets.find((a) => a.name === build.version)?.id;
  return api([`repos/${repo}/releases/assets/${id}`, "-H", "Accept: application/octet-stream"]);
}

/** What a scheduled run needs from GitHub: the `delta` tag's commit and, when it is the head, its version info. */
function scheduleFacts(head) {
  const repo = process.env.GH_REPO;
  if (!repo) throw new Error("GH_REPO is not set");
  // A 404 anywhere, a missing repository included, reads as missing and so builds.
  const commit = deltaCommit(repo);
  const info = commit === head ? parseVersionInfo(versionText(repo, head)) : undefined;
  return { deltaCommit: commit, info };
}

function main(args) {
  const [command, ...rest] = args;
  if (command !== "plan") throw new Error("usage: delta.mjs plan --event <event> --head <sha>");
  const opts = parseOptions(rest, { required: ["--event", "--head"] });
  const event = opts["--event"];
  const head = opts["--head"];
  if (!SHA.test(head)) throw new Error(`--head must be 40 hex characters, got "${head}"`);
  // This repository has no upstreams, so none is passed. Only a scheduled run asks GitHub; needsDelta rejects other events.
  const facts = event === "schedule" ? scheduleFacts(head) : {};
  const build = needsDelta({ event, head, ...facts, upstreams: {} });
  process.stdout.write(`build=${build}\n`);
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`delta: ${e.message}`);
    process.exit(1);
  }
}
