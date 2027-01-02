import { create } from "@bufbuild/protobuf";
import type { v2 } from "@canopy/codex-protocol";
import { AgentToolCallSchema, InteractionKind, InteractionRequestSchema, type ThreadSpec } from "@canopy/contracts";
import {
  agentBusToolSpecs,
  agentBusToolsFor,
  isAgentBusTool,
  isPlatformServer,
  PLATFORM_SERVER,
  viewImageSpec,
} from "@canopy/domain";
import { isMediaTool, type MediaPart } from "../../media/index.ts";
import { publicMcpForm } from "@canopy/domain/questions";
import { Schema } from "effect";
import { decodeJson, decodeJsonObject, jsonObject, jsonString } from "../json.ts";
import type { JsonObject } from "@canopy/domain";
import { toolCallId } from "../tool-call-id.ts";
import { SSH_SHELL } from "../ssh-shell-tool.ts";
import { THREAD_SHELL } from "../thread-shell-tool.ts";
import type { ServerRequestHandler } from "./app-server.ts";
import { RpcError } from "./rpc.ts";
import { UNCONFIRMED_TURN } from "./turn-start-publication.ts";

import type { CodexThreadContext, Entry } from "./thread-types.ts";

/**
 * Name of the platform's view_image among Codex's dynamic tools. Codex has a built-in tool of that name (local image
 * files for models that take images), so the platform's is namespaced (docs/codex-adapter.md, "view_image").
 */
export const CODEX_VIEW_IMAGE_TOOL = "view_image";
export const CODEX_VIEW_IMAGE_NAMESPACE = PLATFORM_SERVER;

function imageTool(): v2.DynamicToolSpec {
  const spec = viewImageSpec();

  return {
    type: "namespace",
    name: CODEX_VIEW_IMAGE_NAMESPACE,
    description: "Canopy platform tools.",
    tools: [
      {
        type: "function",
        name: spec.name,
        description: spec.description,
        inputSchema: decodeJson(spec.inputSchema),
      },
    ],
  };
}

function contentItem(part: MediaPart): v2.DynamicToolCallOutputContentItem {
  if (part.type === "text") return { type: "inputText", text: part.text };
  const url = `data:${part.mimeType};base64,${part.base64}`;

  return part.type === "audio" ? { type: "inputAudio", audioUrl: url } : { type: "inputImage", imageUrl: url };
}

/**
 * Agent bus tools for a thread, as Codex dynamic tools. Codex accepts them only in thread/start and keeps
 * them with the thread (verified live: across resume in a new process and in forks). A fork therefore has
 * its source's tools; the gateway authorizes every call by the caller's depth anyway.
 * Goals are Codex's own (thread/goal/*), not agent bus tools.
 */
export function codexAgentBusTools(depth: number): v2.DynamicToolSpec[] {
  const tools = agentBusToolsFor(depth).filter((name) => name !== "list_agents" && name !== "start_thread");

  return agentBusToolSpecs(tools).map((tool) => ({
    type: "function" as const,
    name: tool.name,
    description: tool.description,
    inputSchema: decodeJson(tool.inputSchema),
  }));
}

/** Dynamic tools of a new thread: the agent bus (when enabled) and image viewer. */
export function dynamicTools(spec: ThreadSpec, viewImage: boolean): { dynamicTools?: v2.DynamicToolSpec[] } {
  const tools = [...(spec.enableAgentBus ? codexAgentBusTools(spec.depth) : []), ...(viewImage ? [imageTool()] : [])];

  return tools.length > 0 ? { dynamicTools: tools } : {};
}

export function isViewImageCall(call: { namespace?: string | null; tool: string }): boolean {
  return call.tool === CODEX_VIEW_IMAGE_TOOL && isPlatformServer(call.namespace);
}

const optionalText = Schema.optionalKey(Schema.NullOr(Schema.String));
const optionalObject = Schema.optionalKey(Schema.NullOr(Schema.JsonObject));

const ApprovalDetails = Schema.Struct({
  command: optionalText,
  cwd: optionalText,
  reason: optionalText,
  kind: optionalText,
  environmentId: optionalText,
  grantRoot: optionalText,
  networkApprovalContext: optionalObject,
  additionalPermissions: optionalObject,
});

const decodeApproval = Schema.decodeUnknownSync(ApprovalDetails);

/** Both clients show the reason even when the timeline already supplies a command or diff. */
function approvalDetails(detail: typeof ApprovalDetails.Type): JsonObject {
  const reason = [
    detail.reason,
    detail.kind && detail.kind !== "command" && `Action: ${detail.kind}`,
    detail.cwd && `Working directory: ${detail.cwd}`,
    detail.environmentId && `Environment: ${detail.environmentId}`,
    detail.grantRoot && `Write access for this session: ${detail.grantRoot}`,
    detail.networkApprovalContext && `Network access: ${JSON.stringify(detail.networkApprovalContext)}`,
    detail.additionalPermissions && `Additional permissions: ${JSON.stringify(detail.additionalPermissions)}`,
  ]
    .filter(Boolean)
    .join("\n");

  return { ...(detail.command && { command: detail.command }), ...(reason && { reason }) };
}

const unconfirmedTurn = {
  contentItems: [{ type: "inputText", text: UNCONFIRMED_TURN }],
  success: false,
} satisfies v2.DynamicToolCallResponse;

async function readLocalMedia(
  options: CodexThreadContext["options"],
  entry: Entry,
  call: v2.DynamicToolCallParams,
): Promise<v2.DynamicToolCallResponse | undefined> {
  if (isViewImageCall(call) && options.viewImage) {
    const args = jsonObject(decodeJson(call.arguments ?? {}));

    const viewed = await options.viewImage(entry.platformId, jsonString(args?.["path"]), args?.["original"] === true);

    return (
      viewed.ok
        ? {
            contentItems: [
              { type: "inputImage", imageUrl: `data:${viewed.mimeType};base64,${viewed.base64}` },
              { type: "inputText", text: viewed.summary },
            ],
            success: true,
          }
        : { contentItems: [{ type: "inputText", text: viewed.message }], success: false }
    ) satisfies v2.DynamicToolCallResponse;
  }

  // Sessions created with dynamic recording tools retain them across resumes and forks.
  if (isPlatformServer(call.namespace) && isMediaTool(call.tool) && options.readMedia) {
    try {
      const parts = await options.readMedia(
        entry.platformId,
        call.tool,
        decodeJson(call.arguments),
        entry.audioInput === true,
      );

      return { success: true, contentItems: parts.map(contentItem) };
    } catch (error) {
      return {
        success: false,
        contentItems: [
          { type: "inputText", text: error instanceof Error ? error.message : "Could not read the recording." },
        ],
      } satisfies v2.DynamicToolCallResponse;
    }
  }

  return undefined;
}

export function serverRequestHandler(ctx: CodexThreadContext): ServerRequestHandler {
  const { options, byCodex, mcpSpecs } = ctx;

  return async (request) => {
    const params = Schema.decodeUnknownSync(
      Schema.Struct({
        threadId: Schema.optionalKey(Schema.String),
        turnId: optionalText,
        itemId: Schema.optionalKey(Schema.String),
      }),
    )(request.params);

    const entry = params.threadId ? byCodex.get(params.threadId) : undefined;

    const interact = (kind: InteractionKind, toolName: string, details: JsonObject = {}) => {
      if (!entry) throw new RpcError(request.method, -32602, "unknown thread");

      return options.interact(
        create(InteractionRequestSchema, {
          requestId: Bun.randomUUIDv7(),
          threadId: entry.platformId,
          turnId: params.turnId ? (entry.platformTurn(params.turnId) ?? "") : "",
          itemId: params.itemId ?? "",
          kind,
          toolName,
          requestJson: JSON.stringify({ ...params, ...details }),
        }),
      );
    };

    switch (request.method) {
      case "item/commandExecution/requestApproval":
      case "item/fileChange/requestApproval": {
        if (entry?.sandboxProfile) return { decision: "decline" };
        const details = approvalDetails(decodeApproval(request.params));

        const answer = await interact(
          InteractionKind.PERMISSION,
          request.method.includes("command") ? "shell" : "apply_patch",
          details,
        );

        return {
          decision: answer.cancelled
            ? "cancel"
            : answer.allow
              ? answer.allowForSession
                ? "acceptForSession"
                : "accept"
              : "decline",
        };
      }

      case "item/permissions/requestApproval": {
        if (entry?.sandboxProfile) return { permissions: {}, scope: "turn" };
        const details = approvalDetails(decodeApproval(request.params));
        const permissions = Schema.decodeUnknownSync(Schema.JsonObject)(request.params.permissions);
        const answer = await interact(InteractionKind.PERMISSION, "permissions", { ...details, permissions });

        return {
          permissions: answer.allow && !answer.cancelled ? permissions : {},
          scope: answer.allow && !answer.cancelled && answer.allowForSession ? "session" : "turn",
        };
      }

      case "item/tool/requestUserInput": {
        const answer = await interact(InteractionKind.QUESTION, "request_user_input", request.params);

        return { answers: answer.cancelled || !answer.answerJson ? {} : JSON.parse(answer.answerJson) };
      }

      case "mcpServer/elicitation/request": {
        const form = publicMcpForm(decodeJsonObject(request.params));
        const answer = await interact(InteractionKind.ELICITATION, "mcp_elicitation", form);

        return answer.cancelled || !answer.answerJson
          ? { action: "decline" }
          : { action: "accept", content: JSON.parse(answer.answerJson) };
      }

      case "item/tool/call": {
        if (!entry) throw new RpcError(request.method, -32602, "unknown thread");
        const call = request.params;

        const local = await readLocalMedia(options, entry, call);

        if (local) return local;

        const connectorAccountId =
          mcpSpecs.get(entry.platformId)?.connectorTools.find((tool) => tool.name === call.tool)?.accountId ?? "";

        // Dynamic tools survive forks. Only the current thread's MCP catalog can offer these shells.
        if (!connectorAccountId && (call.tool === THREAD_SHELL || call.tool === SSH_SHELL))
          throw new RpcError(request.method, -32602, `${call.tool} is available only through Canopy MCP.`);

        const busCall = !connectorAccountId && isAgentBusTool(call.tool);

        const turnId = busCall ? await entry.turnStartPublication.wait(call.turnId) : entry.platformTurn(call.turnId);

        if (busCall && (!turnId || byCodex.get(call.threadId) !== entry)) return unconfirmedTurn;

        const result = await options.callTool(
          create(AgentToolCallSchema, {
            callId: toolCallId(entry.platformId, call.callId),
            threadId: entry.platformId,
            turnId: turnId ?? "",
            itemId: call.callId,
            toolName: call.tool,
            connectorAccountId,
            argumentsJson: JSON.stringify(call.arguments ?? {}),
          }),
        );

        return {
          contentItems: [{ type: "inputText", text: result.content }],
          success: !result.isError,
        } satisfies v2.DynamicToolCallResponse;
      }

      case "currentTime/read":
        return { currentTime: new Date().toISOString() };
      default:
        throw new RpcError(request.method, -32601, "not supported by the Canopy worker");
    }
  };
}
