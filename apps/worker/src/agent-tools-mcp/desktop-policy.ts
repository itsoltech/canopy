import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { qualifiedDesktopRef } from "../agent-tools/desktop-window.ts";
import { BACKGROUND, backgroundArgs } from "./desktop-background.ts";
import type { ToolCall } from "./protocol.ts";
import { bindSessionArguments } from "./session-policy.ts";

type Call = z.infer<typeof ToolCall>;

const blockedTools = new Set(["desktop_session_start", "desktop_session_gc", "desktop_sandbox_exec"]);
const sessionEnd = z.object({ id: z.string().nullish() }).catchall(z.json());
const batchInput = z.object({ commands_json: z.string() });

const batchCommands = z
  .array(
    z.object({ command: z.string(), session: z.string().optional(), args: z.json().optional() }).catchall(z.json()),
  )
  .max(64);

const sessionAction = z.object({ action: z.string().nullish() }).catchall(z.json());

const SESSION_INSTRUCTIONS =
  "Desktop automation and Preview share this thread's fixed session. Omit session: startup flags select it, and Desktop tools do not accept session or extraArgs per call. Do not create another session or bypass this boundary through shell, CLI or sandbox commands. If the task requires a separate session, explain this limitation to the user.";

const backgroundActions = new Set([
  "desktop_click",
  "desktop_expand",
  "desktop_collapse",
  "desktop_select",
  "desktop_toggle",
  "desktop_check",
  "desktop_uncheck",
  "desktop_set_value",
  "desktop_type",
  "desktop_clear",
  "desktop_focus",
  "desktop_scroll",
  "desktop_scroll_to",
]);

const qualifiedRef = z.string().regex(qualifiedDesktopRef);

const backgroundOnly = new Set([
  BACKGROUND,
  "desktop_snapshot",
  "desktop_screenshot",
  "desktop_get",
  "desktop_is",
  "desktop_find",
  "desktop_list_windows",
  "desktop_list_apps",
]);

export function desktopDispatch(params: Call): "background" | "backgroundFirst" | "default" {
  if (backgroundOnly.has(params.name)) return "background";

  return backgroundActions.has(params.name) && qualifiedRef.safeParse(params.arguments["ref_id"]).success
    ? "backgroundFirst"
    : "default";
}

// Only the native adapter can establish non-delivery. Never infer it from text or a missing effect.
const foregroundRefusal = z.object({
  ok: z.literal(false),
  command: z.string(),
  error: z.object({
    code: z.literal("POLICY_DENIED"),
    details: z.object({
      foreground_effect: z.literal(true),
      check: z.literal("foreground").optional(),
      effect: z.enum(["focus_steal", "cursor_move"]).optional(),
      physical_delivery_started: z.literal(false).optional(),
    }),
    disposition: z.object({ delivery: z.literal("not_delivered"), retry: z.literal("safe") }),
    recovery: z.object({
      retryable: z.literal(true),
      requires_fresh_snapshot: z.literal(false),
      strategy: z.literal("request_explicit_policy_then_retry_original"),
    }),
  }),
});

export function needsDesktopForeground(params: Call, result: CallToolResult): boolean {
  if (!result.isError) return false;
  const refusal = foregroundRefusal.safeParse(result.structuredContent).data;

  return !!refusal && params.name === `desktop_${refusal.command.replaceAll("-", "_")}`;
}

function bindEnd(args: Call["arguments"], session: string): Call["arguments"] {
  const parsed = sessionEnd.parse(args);

  if (parsed.id != null && parsed.id !== session) throw new Error(SESSION_INSTRUCTIONS);

  return { ...parsed, id: session };
}

function bindBatch(args: Call["arguments"], session: string): Call["arguments"] {
  const input = batchInput.parse(args);

  if (Buffer.byteLength(input.commands_json) > 1024 * 1024) throw new Error("Desktop batch JSON exceeds 1 MiB");

  const commands = batchCommands.parse(JSON.parse(input.commands_json)).map((item) => {
    const bound = bindSessionArguments(item, session);

    if (item.command === "sandbox") throw new Error(SESSION_INSTRUCTIONS);

    if (item.command === "cursor-overlay") throw new Error("Configure the Desktop cursor outside a batch");
    let boundArgs = item.args;

    if (item.command === "session") {
      const action = sessionAction.parse(item.args ?? {});

      if (action.action === "start" || action.action === "gc") throw new Error(SESSION_INSTRUCTIONS);

      if (action.action === "end") boundArgs = bindEnd(action, session);
    }

    return { ...bound, ...(boundArgs !== undefined && { args: boundArgs }) };
  });

  return { ...args, commands_json: JSON.stringify(commands) };
}

/** Desktop forwards startup globals itself; only supported nested session selectors are rewritten. */
export function bindDesktopCall(params: Call, session: string): Call {
  if (blockedTools.has(params.name)) throw new Error(SESSION_INSTRUCTIONS);

  if (params.name === BACKGROUND) {
    const parsed = backgroundArgs.safeParse(params.arguments);

    if (!parsed.success) throw new Error("Use an exact app name and only the arguments for this background action.");

    return { ...params, arguments: parsed.data };
  }

  if (params.name === "desktop_batch") return { ...params, arguments: bindBatch(params.arguments, session) };

  if (params.name === "desktop_session_end") return { ...params, arguments: bindEnd(params.arguments, session) };

  return params;
}

export function desktopCatalog(tools: Tool[], session: string, allowPhysicalInput?: boolean): Tool[] {
  const mode = allowPhysicalInput
    ? " The owner enabled physical input. On macOS, a ref action can move the shared pointer and bring its window forward."
    : "";

  const snapshotTarget = allowPhysicalInput
    ? " Use app or window_id to inspect a specific window. This selection scopes the snapshot only."
    : " For background work, snapshot the target window by window_id and use its qualified refs for supported accessibility actions. If a menu needs foreground access, explain that the owner can enable Allow physical input for later turns.";

  return tools.flatMap((tool) => {
    if (blockedTools.has(tool.name)) return [];
    const properties = { ...tool.inputSchema.properties };

    if (tool.name === "desktop_session_end")
      properties["id"] = {
        type: "string",
        enum: [session],
        description: "This thread's desktop session. Omit to use it automatically.",
      };

    const batchInstructions =
      tool.name === "desktop_batch"
        ? " Batch entries use {command, session?, args?}; omit session or use this thread's session. Session start, global session gc and sandbox commands are unavailable; session end can only target this thread."
        : "";

    let targetInstructions = tool.name === "desktop_snapshot" ? snapshotTarget : "";

    if (tool.name === "desktop_list_windows")
      targetInstructions += " On a locked Mac, supply only the exact app name for an Accessibility window list.";

    if (tool.name === "desktop_snapshot")
      targetInstructions +=
        " On a locked Mac, supply only the exact app name and the native w-… window_id to read its Accessibility tree.";

    if (allowPhysicalInput && backgroundActions.has(tool.name))
      targetInstructions =
        " On macOS, use a qualified ref to start in the background. Canopy can use the foreground for this one action if needed. Verify the result in a fresh snapshot.";

    if (tool.name === "desktop_select")
      targetInstructions +=
        " For a known option, use the combobox ref and exact value. Confirm the selected option before continuing. Search text alone is insufficient.";

    return [
      {
        ...tool,
        description: `${tool.description ?? ""}\n${SESSION_INSTRUCTIONS}${mode}${batchInstructions}${targetInstructions}`,
        inputSchema: { ...tool.inputSchema, properties },
      },
    ];
  });
}

/** Only tools advertising app can receive it; refs and explicit windows carry their own target. */
export function desktopDefaultApp(params: Call, tool: Tool, app?: string): Call {
  if (
    !app ||
    !Object.hasOwn(tool.inputSchema.properties ?? {}, "app") ||
    params.arguments["screen"] != null ||
    ["app", "window_id", "windowId", "root", "ref", "ref_id", "target", "from_ref", "to_ref"].some((key) =>
      Boolean(params.arguments[key]),
    )
  )
    return params;

  return { ...params, arguments: { ...params.arguments, app } };
}
