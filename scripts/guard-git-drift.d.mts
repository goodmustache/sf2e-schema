export const DEFAULT_REMOTE: string;

/** An error message, or undefined when `cwd`'s guard-git/ is an unedited copy of a tagged commit of `remote`. */
export function checkDrift(cwd: string, remote: string): string | undefined;
