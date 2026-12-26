import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ request, url }) =>
  json(
    encode(
      ui.ListArchivedThreadsResponseSchema,
      await call((api) =>
        api.listArchivedThreads(
          {
            projectIds: url.searchParams.getAll("projectId"),
            workerIds: url.searchParams.getAll("workerId"),
            query: url.searchParams.get("q") ?? "",
            pageToken: url.searchParams.get("pageToken") ?? "",
            pageSize: 20,
            countOnly: url.searchParams.get("countOnly") === "true",
            includeAutoresearch: url.searchParams.get("includeAutoresearch") === "true",
          },
          { signal: request.signal },
        ),
      ),
    ),
  );
