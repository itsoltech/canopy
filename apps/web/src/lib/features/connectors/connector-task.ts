import { page } from "$app/state";
import { findTask, taskHref } from "#lib/features/explore/catalog.ts";
import { addTiming, checkHref, readTiming, sources } from "#lib/features/explore/message-check.ts";
import { requestKey } from "#lib/features/explore/check-request.ts";

/** Only carry a known example and its project across connector pages. Never copy a callback URL. */
export function connectorTask(params: Pick<URLSearchParams, "get">) {
  const task = findTask(params.get("fromTask") ?? "");

  if (!task) return;
  const project = params.get("project") || undefined;
  const query = new URLSearchParams({ fromTask: task.id });
  const connector = task.destination ? undefined : task.connector;
  const source = params.get("check") ?? "";
  const checking = connector && sources(source).includes(connector);
  const timing = checking ? readTiming(params) : undefined;
  const request = checking ? requestKey(params) : undefined;

  if (checking) {
    query.set("check", source);
    addTiming(query, timing);

    if (request) query.set("request", request);
  }

  if (project) query.set("project", project);

  return {
    title: checking ? "Message check" : task.title,
    href: checking ? checkHref(project, source, timing, request) : taskHref(task.id, project),
    connector,
    query,
  };
}

export function connectorHref(href: string) {
  const task = connectorTask(page.url.searchParams);

  if (!task) return href;
  const target = new URL(href, page.url.origin);

  for (const [key, value] of task.query) target.searchParams.set(key, value);

  return target.pathname + target.search + target.hash;
}

const storageKey = (scope: string) => `canopy:connector-task:v1:${scope}`;
const SIGN_IN_MS = 10 * 60_000;

/** Both the web sign-in tab and Desktop can return to bare /connectors. Keep no account or OAuth data. */
export function rememberConnectorTask(scope: string | undefined, messaging = false) {
  if (!scope || page.url.pathname !== "/connectors") return;
  const task = connectorTask(page.url.searchParams);

  try {
    if (!task) {
      sessionStorage.removeItem(storageKey(scope));

      return;
    }

    task.query.set("expires", String(Date.now() + SIGN_IN_MS));

    if (messaging) task.query.set("messaging", "1");
    sessionStorage.setItem(storageKey(scope), task.query.toString());
  } catch {
    // Storage may be disabled. Sign-in still works.
  }
}

export function takeConnectorTask(scope: string) {
  try {
    const saved = sessionStorage.getItem(storageKey(scope));

    if (!saved) return;
    sessionStorage.removeItem(storageKey(scope));
    const params = new URLSearchParams(saved);
    const expires = Number(params.get("expires"));

    if (!Number.isSafeInteger(expires) || expires <= Date.now()) return;
    const task = connectorTask(params);

    if (!task) return;

    if (params.get("messaging") === "1") task.query.set("messaging", "1");

    return `/connectors?${task.query}`;
  } catch {
    return;
  }
}
