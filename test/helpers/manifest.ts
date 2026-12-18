const SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "overrides", "resolutions", "catalog", "catalogs"];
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
export function forbiddenDependencies(manifest: Record<string, unknown>): string[] {
  const out: string[] = [];
  const workspaces = manifest["workspaces"];
  const holders: [string, Record<string, unknown>][] = [["", manifest]];
  if (workspaces !== null && typeof workspaces === "object" && !Array.isArray(workspaces)) holders.push(["workspaces.", workspaces as Record<string, unknown>]);
  for (const [prefix, holder] of holders) {
    for (const section of SECTIONS) {
      if (section in holder) walk(holder[section], prefix + section, out);
    }
  }
  return out;
}
