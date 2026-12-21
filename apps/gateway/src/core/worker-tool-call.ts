import { threadToolRefusal } from "./browser-only.ts";
import { handleRoomTool } from "../bot-rooms/harness-tools.ts";
import { freshOperationResult } from "../bots/operation-delivery.ts";
import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema } from "@canopy/contracts";
import { BOT_OPERATION_RECOVERY_CAPABILITY } from "@canopy/domain/release/protocol";
import { isMemoryTool } from "@canopy/domain/memory-tools";
import { threadMemoryCall } from "./thread-memory.ts";
import type { AgentToolCall } from "@canopy/contracts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { authorizeLocalAutomation } from "./automation-permissions.ts";
import { routeDesktop } from "./remote-desktop.ts";
import { getRemoteDevices } from "./remote-devices.ts";
import { leaseVaultLogin } from "./vault-login-call.ts";
import { LEASE_PROJECT_LOGIN, leaseProjectLogin } from "./project-login-call.ts";
import { attachmentsNote } from "@canopy/domain";
import { parseObject, str } from "@canopy/domain/json";
import { inputAttachment } from "../store/attachments.ts";
import { coreLog, coreRun } from "./core-broadcast.ts";
import { coreState, describeError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

async function callTool(core: GatewayCore, connection: WorkerConnection, call: AgentToolCall) {
  const { workerId } = connection;

  if (
    call.botId &&
    call.toolName === "read_bot_operation" &&
    !connection.hello.capabilities.includes(BOT_OPERATION_RECOVERY_CAPABILITY)
  )
    return create(AgentToolResultSchema, {
      callId: call.callId,
      isError: true,
      content: "Update the worker to read operation receipts.",
    });

  if (call.botId) return core.bots.harnessTools.handle(call, workerId);

  if (isMemoryTool(call.toolName)) return threadMemoryCall(core, call, connection);

  if (call.toolName === "authorize_local_automation") return authorizeLocalAutomation(core, call, connection);

  if (call.toolName === "lease_vault_login") return leaseVaultLogin(core, call, connection);

  if (call.toolName === LEASE_PROJECT_LOGIN) return leaseProjectLogin(core, call, connection);

  if (!call.cancelled && call.connectorAccountId) return core.connectors.handle(call, workerId);

  const result = await core.bus.handle(call, workerId, connection);

  // The result may be a replay of either tool. Only the authoritative answer in this thread can supply files.
  if (result.isError || (call.toolName !== "ask_user" && call.toolName !== "get_answers")) return result;

  const body = parseObject(result.resultJson);

  if (body["status"] !== "answered") return result;
  const id = str(body["question_set_id"]);
  const saved = await coreRun(core, (s) => s.interactionAnswer(id, { threadId: call.threadId, workerId }));
  const files = saved?.attachments;

  if (!files?.length) return result;
  const json = JSON.stringify({ ...body, attachment_note: attachmentsNote(files, true) });

  return create(AgentToolResultSchema, {
    ...result,
    resultJson: json,
    content: json,
    attachments: files.map(inputAttachment),
  });
}

/** Run tool calls concurrently with ingest and track them even when a worker reconnects. */
export async function handleWorkerToolCall(core: GatewayCore, connection: WorkerConnection, call: AgentToolCall) {
  const state = core[coreState];
  state.workerToolCalls++;

  try {
    const refusal = await threadToolRefusal(core, call);

    const roomResult = refusal
      ? create(AgentToolResultSchema, {
          callId: call.callId,
          isError: true,
          content: refusal,
        })
      : await handleRoomTool(core, connection, call);

    if (!roomResult && !call.botId && !call.connectorAccountId && call.toolName === "route_agent_desktop") {
      await routeDesktop(core, connection, call);

      return;
    }

    if (!roomResult && !call.botId && call.toolName === "route_agent_device") {
      await getRemoteDevices(core).route(call, connection);

      return;
    }

    const result = roomResult ?? (await callTool(core, connection, call));

    try {
      const roomRead =
        call.toolName === "read_room_material" ||
        call.toolName === "read_room_history" ||
        call.toolName === "ask_room_owner";

      if (call.botId && (call.toolName === "read_bot_operation" || roomRead) && !result.isError) {
        let fresh: typeof result;
        await connection.sendAuthorizedResult(call.callId, undefined, {
          authorize: async () => {
            fresh = roomRead
              ? ((await handleRoomTool(core, connection, call)) ??
                create(AgentToolResultSchema, {
                  callId: call.callId,
                  isError: true,
                  content: "This room work is unavailable.",
                }))
              : await freshOperationResult(core.bots.harnessTools, call, connection.workerId);
          },
          read: () => fresh,
        });
      } else {
        await connection.write({ case: "agentToolResult", value: result });
      }
    } catch {
      // A worker whose link closed re-sends the call and gets the stored result.
    }
  } catch (cause) {
    coreLog(core, `agent bus call ${call.toolName} failed: ${describeError(cause)}`);
  } finally {
    state.workerToolCalls--;
  }
}
