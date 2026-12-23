import { AgentTool, type AgentToolSessionDefaults } from "@canopy/contracts";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ToolCall } from "./protocol.ts";
import type { BackgroundGrant } from "./desktop-background.ts";

export type AutomationScope = Readonly<{ tool: AgentTool; session: string; defaults?: AgentToolSessionDefaults }>;

export type AutomationCall = z.infer<typeof ToolCall>;

export type LoginLease = { ok: true; requestId: string; turnId: string } | { ok: false; message: string };

/** What a managed tool may ask of its thread's current turn. */
export interface AutomationContext {
  /** The originating browser turn and its connection still own the admission. */
  browserLive?: () => boolean;
  /** Internal snapshot admission only. Never pass to the MCP process. */
  browserMaskKey?: Uint8Array | undefined;
  /** The original Desktop action is still admitted on this turn and connection. */
  desktopLive?: () => boolean;
  /** Bound to one explicitly approved Mac app call, turn and WorkerLink. */
  background?: BackgroundGrant;
  /** Lease a project login for one website. The value then reaches only this worker's memory. */
  leaseLogin?(name: string, origin: string, signal: AbortSignal): Promise<LoginLease>;
}

const sessionArgument = z.object({ session: z.string().optional() });

export const SESSION_INSTRUCTIONS =
  "Automation and Preview share this thread's fixed session. Omit session to use it automatically. Do not create a separate session through shell or CLI commands.";

/** Validate before authorization; never silently redirect a call intended for a different session. */
export function bindSessionArguments(
  args: AutomationCall["arguments"],
  session: string,
  forward = true,
): AutomationCall["arguments"] {
  const parsed = sessionArgument.safeParse(args);

  if (!parsed.success) throw new Error("Invalid automation session argument");

  if (parsed.data.session && parsed.data.session !== session) throw new Error(SESSION_INSTRUCTIONS);
  const { session: _session, ...rest } = args;

  // Desktop forwards its fixed startup --session and does not accept a session MCP argument.
  return forward ? { ...rest, session } : rest;
}

export function sessionCatalog(tools: Tool[], scope: AutomationScope): Tool[] {
  return tools.map((tool) => {
    const properties = { ...tool.inputSchema.properties };

    if (Object.hasOwn(properties, "session"))
      properties["session"] = {
        type: "string",
        enum: [scope.session],
        description: `This thread's ${AgentTool[scope.tool].toLowerCase()} session. Omit to use it automatically.`,
      };

    return {
      ...tool,
      description: `${tool.description ?? ""}\n${SESSION_INSTRUCTIONS}`,
      inputSchema: { ...tool.inputSchema, properties },
    };
  });
}
