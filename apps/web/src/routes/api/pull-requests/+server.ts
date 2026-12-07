import { isEntityId } from "@canopy/domain/computers";
import { error, json } from "@sveltejs/kit";
import { bffSession } from "#lib/server/bff-session.ts";
import { callDomains, moduleListGatewayVersion } from "#lib/server/gateway.ts";
import { listProjectPullRequests } from "#lib/server/github-project-prs.ts";
import { listBoolean, listEnum, listQueryOptions } from "#lib/server/module-list-session.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ url, request, setHeaders }) => {
  setHeaders({ "cache-control": "private, no-store" });
  const params = url.searchParams;
  const projectId = params.get("projectId")?.toLowerCase() ?? "";
  const state = params.get("state") || "open";
  const query = (params.get("query") ?? "").trim();

  if (
    (projectId && !isEntityId(projectId)) ||
    !["open", "draft", "merged", "closed", "all"].includes(state) ||
    query.length > 256
  )
    error(400, "Choose a project, pull request state and a query of up to 256 characters.");

  const filters = {
    ...listQueryOptions(params),
    projectId,
    state,
    query,
    involvement: listEnum(params, "involvement", ["authored", "assigned", "review_requested", "any_mine"]),
    reviewStatus: listEnum(params, "reviewStatus", [
      "approved",
      "changes_requested",
      "review_required",
      "none",
      "unknown",
    ]),
    checksStatus: listEnum(params, "checksStatus", [
      "success",
      "failure",
      "error",
      "pending",
      "expected",
      "none",
      "unknown",
    ]),
    linkedOnly: listBoolean(params, "linkedOnly"),
  };

  const page = await callDomains(({ github, computers }) =>
    listProjectPullRequests(bffSession().moduleLists, github, computers, filters, request.signal, (signal) =>
      moduleListGatewayVersion("ListProjectPullRequests", signal),
    ),
  );

  return json(page);
};
