/** The proxy, CA and host variables each network tool gets, when set (RELEASE-006). */
export const NETWORK_NAMES: {
  readonly gh: readonly string[];
  readonly git: readonly string[];
};
/** The variables of `env` that `gh` gets, when set: the proxy ones, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `GH_HOST` and `GH_ENTERPRISE_TOKEN`. */
export function ghEnv(env: NodeJS.ProcessEnv): Record<string, string>;
/** The variables of `env` that a networked `git` gets, when set: the proxy ones, `ALL_PROXY` and `all_proxy` (which git's libcurl also reads), `GIT_SSL_CAINFO` and `GIT_SSL_CAPATH`. */
export function gitEnv(env: NodeJS.ProcessEnv): Record<string, string>;
/** This process's values of every name in `NETWORK_NAMES` that is set. */
export function processNetworkEnv(): Record<string, string>;
