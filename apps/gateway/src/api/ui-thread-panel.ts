import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { GatewayCore } from "../core/core.ts";
import { actorUserId } from "./actor.ts";
import { connectorGuard } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";

/** Allowlist DTO: no endpoints, headers, errors, auth hints or credentials. */
export async function threadPanel(core: GatewayCore, user: string, threadId: string) {
  const thread = await core.getThread(threadId);

  const connectors = await core.connectors.run((store) =>
    store.threadPanel(user, thread.workerId, thread.projectId, threadId),
  );

  return create(ui.ThreadPanelSchema, {
    connectors,
    schedules: await core.listSchedules(create(ui.ListSchedulesRequestSchema, { threadId })),
    watchdogs: await core.watchdogs.listForThread(threadId),
  });
}

export function threadPanelHandlers(core: GatewayCore): Pick<UiHandlers, "getThreadPanel" | "setThreadConnectorGrant"> {
  return {
    getThreadPanel: (request, context) =>
      connectorGuard(() => threadPanel(core, actorUserId(core, context), request.threadId)),
    setThreadConnectorGrant: (request, context) =>
      connectorGuard(async () => {
        const user = actorUserId(core, context);
        await core.getThread(request.threadId);
        await core.connectors.run((store) => store.threadGrant(user, request));

        return threadPanel(core, user, request.threadId);
      }),
  };
}
