const SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
  "overrides",
  "resolutions",
  "catalog",
  "catalogs",
];
const FORBIDDEN_KEY = /(^|[/>])(typescript|oxlint-tsgolint)(@.*)?$/;
const FORBIDDEN_ALIAS = /^npm:(typescript|oxlint-tsgolint)(@|$)/;

function walk(node: unknown, path: string, out: string[]): void {
  if (typeof node === "string") {
    if (FORBIDDEN_ALIAS.test(node)) out.push(`${path}=${node}`);
  } else if (node !== null && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (FORBIDDEN_KEY.test(key)) out.push(`${path}.${key}`);
      walk(value, `${path}.${key}`, out);
    }
  }
}

/** Every place a package manifest names `typescript` or `oxlint-tsgolint`: as a key or an `npm:` alias value in a dependency section, override, resolution or catalog (top level or under `workspaces`). */
export function forbiddenDependencies(
  manifest: Record<string, unknown>,
): string[] {
  const out: string[] = [];
  const workspaces = manifest["workspaces"];
  const holders: [string, Record<string, unknown>][] = [["", manifest]];
  if (
    workspaces !== null &&
    typeof workspaces === "object" &&
    !Array.isArray(workspaces)
  )
    holders.push(["workspaces.", workspaces as Record<string, unknown>]);
  for (const [prefix, holder] of holders) {
    for (const section of SECTIONS) {
      if (section in holder) walk(holder[section], prefix + section, out);
    }
  }
  return out;
}

const FORMATTER_CONFIG =
  /(^|\/)(\.prettierrc[^/]*|prettier\.config\.[^/]*|\.prettierignore|\.editorconfig|\.oxfmtrc[^/]*|oxfmt\.config\.[^/]*)$/;
const FORMATTER_PACKAGE = /^(prettier($|-)|@prettier\/|oxfmt$)/;

/** The tracked paths, outside `guard-git/`, that `bun fmt` reads as configuration at any depth. */
export function formatterConfigFiles(files: string[]): string[] {
  return files.filter(
    (f) => !f.startsWith("guard-git/") && FORMATTER_CONFIG.test(f),
  );
}

/** Every `prettier` key, and every formatter package in the four dependency sections, of a package manifest: `bun fmt` reads the key, and the packages would be a second formatter beside Bun's. */
export function formatterSettings(manifest: Record<string, unknown>): string[] {
  const out: string[] = [];
  if ("prettier" in manifest) out.push("prettier");
  for (const section of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    const deps = manifest[section];
    if (deps === null || typeof deps !== "object") continue;
    for (const name of Object.keys(deps))
      if (FORMATTER_PACKAGE.test(name)) out.push(`${section}.${name}`);
  }
  return out;
}
