import { isEntityId } from "@canopy/domain/computers";
import { error, json } from "@sveltejs/kit";
import { bffSession } from "#lib/server/bff-session.ts";
import { callDomains } from "#lib/server/gateway.ts";
import { listProjectPullRequests } from "#lib/server/github-project-prs.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ url, request, setHeaders }) => {
  setHeaders({ "cache-control": "private, no-store" });
  const projectId = url.searchParams.get("projectId") ?? "";
  const state = url.searchParams.get("state") || "open";
  const query = (url.searchParams.get("query") ?? "").trim();
  const limit = Number(url.searchParams.get("limit") || 30);
  const cursor = url.searchParams.get("cursor") ?? "";

  if (
    (projectId && !isEntityId(projectId)) ||
    !["open", "draft", "merged", "closed", "all"].includes(state) ||
    query.length > 256
  )
    error(400, "Choose a project, pull request state and a query of up to 256 characters.");

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || (cursor && !/^[A-Za-z0-9_-]{22}$/.test(cursor)))
    error(400, "Invalid pull request page.");

  const page = await callDomains(({ github, computers }) =>
    listProjectPullRequests(
      bffSession().moduleLists,
      github,
      computers,
      { projectId, state, query, limit, cursor },
      request.signal,
    ),
  );

  return json(page);
};
