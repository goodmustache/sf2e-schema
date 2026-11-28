/**
 * Highest release tag (`vX.Y.Z`, compared numerically), or undefined when there is none.
 * Pre-release and non-semver `v*` tags are ignored. Throws if `git tag` fails.
 */
export function latestTag(cwd?: string, env?: NodeJS.ProcessEnv): string | undefined;
