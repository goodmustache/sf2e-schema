// Environments for the child processes of tests, built from scratch by variable name (RELEASE-010).

/**
 * `PATH`, `DO_NOT_TRACK` when set (a Bun child run with an empty `--config` skips `telemetry = false`), and no user git
 * configuration: no signing, hooks or templates. Add what a test needs through `extra`.
 */
export function testEnv(
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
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
export function bufEnv(
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  const token = process.env["BUF_TOKEN"];
  return testEnv({
    HOME: process.env["HOME"],
    ...(token === undefined ? {} : { BUF_TOKEN: token }),
    ...extra,
  });
}

const PROXY = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
];

/**
 * Every name a network child may get, each with its own value, and an unrelated `SECRET`, to give a script whose network
 * children must get only the ones RELEASE-006 names for their tool. The values reach no network: the children are stubs
 * or local.
 */
export const NETWORK_TEST_ENV = {
  HTTP_PROXY: "http://127.0.0.1:9/upper-http",
  HTTPS_PROXY: "http://127.0.0.1:9/upper-https",
  NO_PROXY: "upper.example.invalid",
  http_proxy: "http://127.0.0.1:9/lower-http",
  https_proxy: "http://127.0.0.1:9/lower-https",
  no_proxy: "lower.example.invalid",
  ALL_PROXY: "http://127.0.0.1:9/upper-all",
  all_proxy: "http://127.0.0.1:9/lower-all",
  SSL_CERT_FILE: "/nonexistent/cert.pem",
  SSL_CERT_DIR: "/nonexistent/certs",
  GIT_SSL_CAINFO: "/nonexistent/git-ca.pem",
  GIT_SSL_CAPATH: "/nonexistent/git-certs",
  GH_HOST: "github.com",
  GH_ENTERPRISE_TOKEN: "enterprise-token",
  SECRET: "s",
};

/** The names of `NETWORK_TEST_ENV` that `tool`'s child gets besides its own, as RELEASE-006 lists them. */
export function networkNames(tool: "gh" | "git"): string[] {
  const own = {
    gh: ["SSL_CERT_FILE", "SSL_CERT_DIR", "GH_HOST", "GH_ENTERPRISE_TOKEN"],
    git: ["ALL_PROXY", "all_proxy", "GIT_SSL_CAINFO", "GIT_SSL_CAPATH"],
  };
  return [...PROXY, ...own[tool]];
}
