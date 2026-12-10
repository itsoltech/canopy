import { threadMemoryAccess } from "../store/thread-memory-access.ts";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { create } from "@bufbuild/protobuf";
import { type AgentToolCall, AgentToolResultSchema } from "@canopy/contracts";
import { Schema } from "effect";
import { executeMemoryTool } from "../memory/tools.ts";
import { isUuid } from "../store/agent-bus-queries.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { failure } from "./agent-bus-context.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { withTurnPermissionMutation } from "./turn-permission-state.ts";

const decodeArguments = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject));

export async function threadMemoryCall(core: GatewayCore, call: AgentToolCall, connection: WorkerConnection) {
  const refused = () => failure(call.callId, "Memory is unavailable for this turn.");

  const {
    actions,
    options: { runtime, userId, instanceId },
  } = core[coreState];

  const { workerId, registrationEpoch } = connection;
  const deadline = call.expiresAt ? timestampDate(call.expiresAt).getTime() : Infinity;
  const live = () => Date.now() < deadline && connection.isOpen && core.link.connections.get(workerId) === connection;

  if (
    !live() ||
    registrationEpoch === undefined ||
    call.cancelled ||
    call.botId ||
    call.connectorAccountId ||
    ![call.callId, call.threadId, call.turnId].every(isUuid) ||
    call.argumentsJson.length > 80_000
  )
    return refused();

  try {
    const args = decodeArguments(call.argumentsJson);

    return await withTurnPermissionMutation(runtime, call.threadId, () =>
      actions.transaction(async () => {
        const access = await actions.run(threadMemoryAccess(call, userId, workerId, instanceId, registrationEpoch));

        if (!access || !live()) return refused();
        const { projectId, canWrite } = access;

        const result = await executeMemoryTool(
          runtime,
          {
            ownerId: userId,
            scopes: [
              { kind: "worker", projectId, workerId },
              { kind: "project", projectId },
            ],
            source: { kind: "thread", id: call.threadId, turnId: call.turnId },
            canWrite,
          },
          call.toolName,
          args,
          call.callId,
          (effect) => actions.run(effect),
        );

        const json = JSON.stringify(result);

        return create(AgentToolResultSchema, {
          callId: call.callId,
          isError: "error" in result,
          content: json,
          resultJson: json,
        });
      }),
    );
  } catch {
    return refused();
  }
}
