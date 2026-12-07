import { isEntityId } from "@canopy/domain/computers";
import { error, json } from "@sveltejs/kit";
import { bffSession } from "#lib/server/bff-session.ts";
import { callDomains } from "#lib/server/gateway.ts";
import { listIssues } from "#lib/server/issue-list.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ url, request, setHeaders }) => {
  setHeaders({ "cache-control": "private, no-store" });
  const projectId = url.searchParams.get("projectId")?.toLowerCase() ?? "";
  const sourceId = url.searchParams.get("sourceId")?.toLowerCase() ?? "";
  const state = url.searchParams.get("state") || "all";
  const assignee = url.searchParams.get("assignee") || "all";
  const query = url.searchParams.get("query") ?? "";
  const size = url.searchParams.get("limit");
  const limit = size ? Number(size) : 30;
  const cursor = url.searchParams.get("cursor") ?? "";

  if (
    (projectId && !isEntityId(projectId)) ||
    (sourceId && !isEntityId(sourceId)) ||
    !["open", "closed", "unknown", "all"].includes(state) ||
    (!["all", "me", "unassigned"].includes(assignee) && (!sourceId || !/^user:[^\s\p{Cc}]{1,128}$/u.test(assignee))) ||
    query.length > 256
  )
    error(400, "Choose a valid issue filter and a query of up to 256 characters.");

  if (
    url.searchParams.has("homeId") ||
    (size && !/^\d+$/.test(size)) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (cursor && !/^[A-Za-z0-9_-]{22}$/.test(cursor))
  )
    error(400, "Invalid issue page.");

  const page = await callDomains(({ connectors, computers }) =>
    listIssues(
      bffSession().moduleLists,
      connectors,
      computers,
      { projectId, sourceId, state, assignee, query: query.trim(), limit, cursor },
      request.signal,
    ),
  );

  return json(page);
};
