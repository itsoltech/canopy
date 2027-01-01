import type { ReadonlyURL } from "$app/state";
import type { ExploreTask } from "./catalog.ts";

type Location = Pick<ReadonlyURL, "pathname" | "searchParams" | "hash">;

/** Settings may be a shallow route over the example. Follow only the relevant topic. */
export function guideRoute(task: ExploreTask, url: Location, entered: boolean, route?: string | null) {
  const { pathname, searchParams, hash } = url;

  if (pathname === "/explore" && searchParams.get("task") === task.id) return "example";

  if (pathname === "/settings/general" && hash === "#topic-modules" && (!task.destination || task.destination.module))
    return "modules";

  if (
    (!task.destination || task.id === "personal-bot") &&
    (pathname === "/settings/providers" ||
      pathname === "/settings/workers" ||
      pathname.startsWith("/settings/workers/") ||
      (pathname === "/settings/agent-tools" && hash === "#topic-access"))
  )
    return "setup";

  if (!task.destination) {
    if (
      pathname === "/connectors" &&
      task.connector &&
      searchParams.get("fromTask") === task.id &&
      !searchParams.has("messaging") &&
      (!hash || hash === "#topic-accounts")
    )
      return "connection";

    if (pathname === "/setup/privacy") return "privacy";

    return;
  }

  switch (task.id) {
    case "memory":
      if (pathname === "/settings/memory" && (!hash || hash === "#topic-notes")) return "destination";
      break;
    case "phone":
      if (pathname === "/settings/mobile" && (!hash || hash === "#topic-pairing")) return "destination";
      break;
    case "review-pr":
      if (pathname === "/pull-requests") return "destination";

      if (entered && route === "/pull-requests/[id]") return "review";
      break;
    case "personal-bot":
      if (pathname === "/bots" && searchParams.get("create") === "personal") return "destination";

      if (entered && route === "/bots/[botId]" && searchParams.has("starter")) return "bot";
      break;
    case "slack-bot":
      if (
        pathname === "/connectors" &&
        searchParams.get("fromTask") === task.id &&
        searchParams.get("messaging") === "1" &&
        (!hash || hash === "#topic-messaging")
      )
        return "destination";

      if (entered && (route === "/bots/[botId]" || (pathname === "/bots" && !searchParams.has("create"))))
        return "messengers";
      break;
    case "skill":
      if (pathname === "/skills" && (!hash || hash === "#topic-skills")) return "destination";
      break;
    default: {
      if (pathname !== "/automations") break;

      // The page consumes the link once and removes the query while the editor remains open.
      const template = searchParams.get("template");
      const next = searchParams.get("new");

      if (template === null && next === null) return entered ? "destination" : undefined;

      if (
        task.id === "reminder"
          ? next === "task" && !template
          : !next && task.destination.href === `/automations?template=${template}`
      )
        return "destination";
    }
  }
}
