import { connectors } from "@canopy/contracts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(connectors.SetConnectorAccessRequestSchema),
  reply: messageReply(connectors.ConnectorAccountResponseSchema),
  call: (domains, { params, body }) => {
    const allProjects = body.allProjects ?? (body.projectIds.length ? false : undefined);

    return domains.connectors.setConnectorAccess({ ...body, accountId: params.accountId, allProjects });
  },
});
