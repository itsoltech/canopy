import { error } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { messageReply, rpcRoute, type RpcEvent } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

const reply = messageReply(ui.DiagnosticsLogsJobSchema);

async function jobId({ params }: RpcEvent<{ id: string }>) {
  if (!/^[a-f0-9-]{36}$/.test(params.id)) error(400, "Choose a log collection");

  return params.id;
}

export const GET: RequestHandler = rpcRoute({
  body: { read: jobId },
  reply,
  noStore: true,
  call: (domains, { body }) => domains.diagnostics.getDiagnosticsLogsJob({ jobId: body }),
});

export const DELETE: RequestHandler = rpcRoute({
  body: {
    read: (event) => {
      const { request, url } = event;

      if (
        request.headers.get("origin") !== url.origin ||
        !request.headers.get("content-type")?.startsWith("application/json")
      )
        error(403, "Open Diagnostics to cancel this collection");

      return jobId(event);
    },
  },
  reply,
  noStore: true,
  call: (domains, { body }) => domains.diagnostics.cancelDiagnosticsLogs({ jobId: body }),
});
