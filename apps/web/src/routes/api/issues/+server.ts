import { isEntityId } from "@canopy/domain/computers";
import { error, json } from "@sveltejs/kit";
import { bffSession } from "#lib/server/bff-session.ts";
import { callDomains, moduleListGatewayVersion } from "#lib/server/gateway.ts";
import { listIssues } from "#lib/server/issue-list.ts";
import { listEnum, listParameter, listQueryOptions } from "#lib/server/module-list-session.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ url, request, setHeaders }) => {
  setHeaders({ "cache-control": "private, no-store" });
  const params = url.searchParams;
  const projectId = params.get("projectId")?.toLowerCase() ?? "";
  const sourceId = params.get("sourceId")?.toLowerCase() ?? "";
  const state = params.get("state") || "all";
  const assignee = params.get("assignee") || "all";
  const query = params.get("query") ?? "";
  const author = listParameter(params, "author") ?? "";
  const provider = listEnum(params, "provider", ["github", "linear", "atlassian"]);
  const paging = listQueryOptions(params);

  if (
    (projectId && !isEntityId(projectId)) ||
    (sourceId && !isEntityId(sourceId)) ||
    !["open", "closed", "unknown", "all"].includes(state) ||
    (!["all", "me", "unassigned"].includes(assignee) && (!sourceId || !/^user:[^\s\p{Cc}]{1,128}$/u.test(assignee))) ||
    (!["", "all", "me"].includes(author) && (!sourceId || !/^user:[^\s\p{Cc}]{1,128}$/u.test(author))) ||
    query.length > 256
  )
    error(400, "Choose a valid issue filter and a query of up to 256 characters.");

  if (params.has("homeId")) error(400, "Invalid issue page.");

  if (paging.repository && provider && provider !== "github") error(400, "Choose GitHub to filter by repository.");

  const page = await callDomains(({ connectors, computers }) =>
    listIssues(
      bffSession().moduleLists,
      connectors,
      computers,
      {
        ...paging,
        projectId,
        sourceId,
        state,
        assignee,
        query: query.trim(),
        author: author === "all" ? "" : author,
        provider: paging.repository ? "github" : provider,
      },
      request.signal,
      (signal) => moduleListGatewayVersion("ListIssues", signal),
    ),
  );

  return json(page);
};
