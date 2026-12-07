import { connectors } from "@canopy/contracts";
import { trackedHome } from "#lib/features/tracked/homes.ts";
import type { TrackedPage } from "#lib/features/tracked/tracked-feed.svelte.ts";
import { requestJson } from "#lib/shared/http.ts";
import { objectOf, objectsOf, str } from "#lib/shared/json.ts";
import { decode } from "#lib/shared/wire.ts";

/** An issue of the owner's list, with the gateway that listed it (`""`: this one). */
export type IssueRow = connectors.IssueListItem & { homeId: string };

/** How one account (one Jira site) answered, with the gateway it belongs to. */
export type IssueSourceEntry = connectors.IssueSourceStatus & { homeId: string };

export type IssueState = "open" | "closed" | "all";

export interface IssueQuery {
  state: IssueState;
  /** `me`: only issues assigned to the owner's account on each source. */
  assignee: "all" | "me";
  projectId: string;
  sourceId: string;
  query: string;
}

/** One page of the owner's issues from every connected account, merged across linked computers. */
export async function listIssues(
  filters: IssueQuery,
  cursor: string,
  signal: AbortSignal,
): Promise<TrackedPage<IssueRow, IssueSourceEntry>> {
  const query = new URLSearchParams({ state: filters.state, assignee: filters.assignee, limit: "30" });
  const text = filters.query.trim();

  if (filters.projectId) query.set("projectId", filters.projectId);

  if (filters.sourceId) query.set("sourceId", filters.sourceId);

  if (text) query.set("query", text);

  if (cursor) query.set("cursor", cursor);
  const body = objectOf(await requestJson("GET", `/api/issues?${query}`, undefined, 40_000, signal));

  return {
    items: objectsOf(body["items"]).map((item) => ({
      ...decode(connectors.IssueListItemSchema, item),
      homeId: str(item["homeId"]),
    })),
    sources: objectsOf(body["sources"]).map((source) => ({
      ...decode(connectors.IssueSourceStatusSchema, source),
      homeId: str(source["homeId"]),
    })),
    homes: objectsOf(body["homes"]).flatMap(trackedHome),
    nextCursor: str(body["nextCursor"]),
  };
}
