import type { NoteEntry } from "@canopy/domain/release/notes";

/** PR numbers identify the same feature across channels, including broad scopes like web. */
const examples = new Map<number, string>([
  [1944, "desktop"],
  [1911, "skill"],
  [1906, "slack-bot"],
  [1899, "browser"],
  [1868, "daily-review"],
  [1749, "review-pr"],
  [1675, "personal-bot"],
  [1495, "slack-bot"],
  [1391, "skill"],
  [1098, "memory"],
  [942, "slack-bot"],
  [872, "browser"],
  [525, "review-pr"],
]);

const pages = new Map<number, string>([
  [1947, "/settings/appearance#topic-interface"],
  [1914, "/settings/threads#topic-thread-list"],
  [1898, "/settings/threads#topic-thread-list"],
  [1894, "/settings/threads#topic-thread-list"],
  [1889, "/settings/agent-tools#topic-access"],
  [1858, "/settings/app-updates#topic-status"],
  [1857, "/settings/agent-tools#topic-access"],
  [1855, "/settings/workers#topic-pools"],
  [1849, "/settings/providers#topic-limits"],
  [1848, "/settings/appearance#topic-navigation"],
  [1821, "/settings/app-updates#topic-status"],
  [1785, "/settings/appearance#topic-interface"],
  [1756, "/skills"],
  [1755, "/settings/providers#topic-limits"],
  [1750, "/issues"],
  [1748, "/connectors"],
  [1623, "/connectors/mcp-server"],
  [1524, "/settings/app-updates#topic-status"],
  [1465, "/skills"],
  [1406, "/connectors/github"],
  [1405, "/skills"],
  [1303, "/skills#topic-computers"],
  [981, "/connectors/github"],
  [487, "/connectors/github"],
]);

const areas = new Map<string, string>([
  ["environment", "/skills"],
  ["github", "/pull-requests"],
  ["memory", "/settings/memory"],
  ["pools", "/settings/workers#topic-pools"],
  ["providers", "/settings/providers"],
  ["slack", "/connectors"],
]);

type Destination = { example: string; href?: never } | { href: string; example?: never };

/** Only registered PRs and scopes can open a feature. Neither the release text nor its URL is a route. */
export function featureDestination(entry: NoteEntry, homes: ReadonlyMap<string, string>): Destination | undefined {
  if (entry.type !== "feat") return;
  const scope = entry.scope.trim().toLowerCase();
  const example = (entry.pr && examples.get(entry.pr)) || (scope === "browser" ? "browser" : undefined);

  if (example) return { example };

  const href = (entry.pr && pages.get(entry.pr)) || areas.get(scope) || homes.get(scope);

  return href ? { href } : undefined;
}
