#!/usr/bin/env node
// Repository hygiene checks run in CI (zero dependencies):
//   - no source PDFs or raw extraction output are tracked
//   - required legal files exist and contain the required notices
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { errorForLog, escapeForLog } from "./cli.mjs";

function main() {
  const errors = [];
  const ls = spawnSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  const stderr = String(ls.stderr ?? "").trim();
  if (stderr) console.error(`repo-guard: ${escapeForLog(stderr)}`);
  if (ls.error || ls.status !== 0) {
    console.error(`repo-guard: git ls-files failed: ${ls.error ? errorForLog(ls.error) : escapeForLog(ls.signal ? `signal ${ls.signal}` : `exit ${ls.status}`)}`);
    process.exit(1);
  }
  // Tracked files come from `ls-files -z`, so a path git would quote (non-ASCII, control characters) is matched as written.
  const tracked = ls.stdout.split("\0").filter(Boolean);

  for (const f of tracked) {
    if (/\.pdf$/i.test(f) || /(^|\/)raw\//.test(f)) errors.push(`forbidden file is tracked: ${escapeForLog(f)}`);
  }

  for (const f of ["LICENSE", "NOTICE", "LEGAL.md"]) {
    if (!existsSync(f)) errors.push(`missing required file: ${f}`);
  }

  if (existsSync("LEGAL.md")) {
    const legal = readFileSync("LEGAL.md", "utf8");
    const required = [
      "uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo's Community Use Policy (paizo.com/licenses/communityuse)",
      "We are expressly prohibited from charging you to use or access this content.",
      "is not published, endorsed, or specifically approved by Paizo.",
      "This product is licensed under the ORC License located at the Library of Congress at TX 9-307-067",
      "Reserved Material",
      "Expressly Designated Licensed Material",
      "Game mechanics in this repository, whether reproduced, paraphrased or summarized",
    ];
    for (const r of required) if (!legal.includes(r)) errors.push(`LEGAL.md is missing required notice text: "${r}"`);
  }

  for (const e of errors) console.log(`ERROR ${e}`);
  if (!errors.length) console.log("repo-guard: ok");
  process.exit(errors.length ? 1 : 0);
}

try {
  main();
} catch (e) {
  console.error(`repo-guard: ${errorForLog(e)}`);
  process.exit(1);
}
