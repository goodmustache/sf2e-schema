// Environments for the child processes of tests, built from scratch by variable name (RELEASE-010).

/**
 * `PATH`, `DO_NOT_TRACK` when set (a Bun child run with an empty `--config` skips `telemetry = false`), and no user git
 * configuration: no signing, hooks or templates. Add what a test needs through `extra`.
 */
export function testEnv(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  const doNotTrack = process.env["DO_NOT_TRACK"];
  return {
    PATH: process.env["PATH"],
    ...(doNotTrack === undefined ? {} : { DO_NOT_TRACK: doNotTrack }),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    ...extra,
  };
}

/** `testEnv` plus what `buf` needs: `HOME` for its cache and `BUF_TOKEN` when set. */
export function bufEnv(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  const token = process.env["BUF_TOKEN"];
  return testEnv({ HOME: process.env["HOME"], ...(token === undefined ? {} : { BUF_TOKEN: token }), ...extra });
}
