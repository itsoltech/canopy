import { toJson } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { json } from "@sveltejs/kit";
import { bffSession } from "#lib/server/bff-session.ts";
import { readMessage } from "#lib/server/body.ts";
import { callDomains } from "#lib/server/gateway.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request, setHeaders }) => {
  setHeaders({ "cache-control": "private, no-store" });
  const input = await readMessage(request, github.ResolveProjectPullRequestRequestSchema);

  const result = await callDomains((api) =>
    api.github.resolveProjectPullRequest(input, { signal: bffSession().moduleLists.signal(request.signal) }),
  );

  return json(toJson(github.ResolveProjectPullRequestResponseSchema, result));
};
