/** Builds one channel's site into `out`, which must be absent or an empty directory. Throws before writing on invalid input. */
export function buildSite(i: {
  channel: "delta" | "semver";
  commit: string;
  repository?: string;
  root?: string;
  out: string;
}): void;
