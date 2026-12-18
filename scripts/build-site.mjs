#!/usr/bin/env bun
// Builds one channel's site (docs/specs/release.md), run from the repository root.
//
//   build-site.mjs --channel <delta|semver> --commit <sha> --out <dir>
//
// The repository for links comes from GITHUB_REPOSITORY (default goodmustache/sf2e-schema). The
// output directory must be absent or empty; nothing is deleted. It holds v1/ (the JSON Schemas),
// index.html and version.json, with links relative to the site.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { parseVersion } from "./release.mjs";
import {
  checkRepository,
  errorForLog,
  escapeForLog,
  parseJson,
  parseOptions,
} from "./cli.mjs";

const DEFAULT_REPOSITORY = "goodmustache/sf2e-schema";
const SHA = /^[0-9a-f]{40}$/;
const CHANNELS = new Set(["delta", "semver"]);

const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

function renderIndex({ channel, version, repository, files }) {
  const url = `https://github.com/${escapeHtml(repository)}`;
  const built =
    channel === "semver"
      ? `version ${escapeHtml(version)}`
      : "the latest <code>main</code>";
  const pinned =
    channel === "delta" ? " For a pinned version, use a tagged release." : "";
  const items = files.map(
    (n) => `<li><a href="v1/${escapeHtml(n)}">v1/${escapeHtml(n)}</a></li>`,
  );
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>sf2e-schema JSON Schemas</title></head><body>",
    "<h1>sf2e-schema JSON Schemas (v1)</h1>",
    `<p>JSON Schema (draft 2020-12) for the proto3 JSON mapping of <a href="${url}">sf2e-schema</a>, built from ${built}. Use <code>*.jsonschema.strict.json</code> to validate authored data.${pinned}</p>`,
    "<ul>",
    ...items,
    "</ul>",
    "<hr>",
    "<p>sf2e-schema uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo's Community Use Policy (paizo.com/licenses/communityuse). We are expressly prohibited from charging you to use or access this content. sf2e-schema is not published, endorsed, or specifically approved by Paizo. For more information about Paizo Inc. and Paizo products, visit paizo.com.</p>",
    `<p>See <a href="${url}/blob/main/LEGAL.md">LEGAL.md</a> for the ORC notice and attribution.</p>`,
    "</body></html>",
    "",
  ].join("\n");
}

/** Builds one channel's site into `out`, which must be absent or an empty directory. Throws before writing on invalid input. */
export function buildSite({ channel, commit, repository, root = ".", out }) {
  if (!CHANNELS.has(channel))
    throw new Error(`unknown channel ${escapeForLog(String(channel))}`);
  if (typeof commit !== "string" || !SHA.test(commit))
    throw new Error(
      `commit must be 40 lowercase hex characters, got ${escapeForLog(String(commit))}`,
    );
  const repo = repository || DEFAULT_REPOSITORY;
  checkRepository(repo);
  if (!out) throw new Error("missing out");
  const rootDir = resolve(root);
  const outDir = resolve(out);
  const version = parseJson(
    readFileSync(join(rootDir, "package.json"), "utf8"),
    "package.json",
  )?.version;
  if (!parseVersion(version))
    throw new Error(
      `version ${escapeForLog(String(version))} is not X.Y.Z without leading zeros`,
    );
  const schemaDir = join(rootDir, "gen", "jsonschema");
  const files = existsSync(schemaDir)
    ? readdirSync(schemaDir)
        .filter((f) => f.endsWith(".json"))
        .sort()
    : [];
  if (files.length === 0) throw new Error("no files in gen/jsonschema");
  if (
    existsSync(outDir) &&
    (!statSync(outDir).isDirectory() || readdirSync(outDir).length > 0)
  ) {
    throw new Error(
      `out ${escapeForLog(outDir)} must be absent or an empty directory`,
    );
  }

  mkdirSync(join(outDir, "v1"), { recursive: true });
  for (const f of files)
    copyFileSync(join(schemaDir, f), join(outDir, "v1", f));
  writeFileSync(
    join(outDir, "index.html"),
    renderIndex({ channel, version, repository: repo, files }),
  );
  writeFileSync(
    join(outDir, "version.json"),
    `${JSON.stringify({ channel, version, commit, upstreams: {} }, null, 2)}\n`,
  );
}

if (import.meta.main) {
  try {
    const opts = parseOptions(process.argv.slice(2), {
      required: ["--channel", "--commit", "--out"],
    });
    buildSite({
      channel: opts["--channel"],
      commit: opts["--commit"],
      out: opts["--out"],
      repository: process.env.GITHUB_REPOSITORY,
    });
  } catch (e) {
    console.error(`build-site: ${errorForLog(e)}`);
    process.exit(1);
  }
}
