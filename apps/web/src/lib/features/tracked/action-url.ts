const ORIGIN = "https://github.com";
const ownerName = "[a-z0-9][a-z0-9-]{0,38}";
const repoPath = new RegExp(`^/${ownerName}/(?!\\.{1,2}$)[a-z0-9_.-]{1,100}$`, "i");
const managePath = new RegExp(`^/(?:organizations/${ownerName}/)?settings/installations/[1-9][0-9]{0,19}$`, "i");
const installPath = /^\/apps\/[a-z0-9][a-z0-9-]{0,99}\/installations\/new$/u;

/** The GitHub pages each diagnostic action may open. Any other action opens no address. */
const paths = new Map([
  ["install_app", installPath],
  ["manage_installation", managePath],
  ["open_repository", repoPath],
]);

/**
 * A diagnostic's address when it is the canonical GitHub page for its action: an app install, an installation's
 * settings or a repository on `https://github.com`. Anything else, also from a linked computer, becomes "".
 */
export function diagnosticActionUrl(value: string, action: string): string {
  const path = paths.get(action);

  if (!path || value.length > 256 || !value.startsWith(`${ORIGIN}/`)) return "";
  const url = URL.parse(value);

  if (!url || url.origin !== ORIGIN || value !== `${ORIGIN}${url.pathname}`) return "";

  return path.test(url.pathname) ? value : "";
}
