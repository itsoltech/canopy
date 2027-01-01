import { create } from "@bufbuild/protobuf";
import { AgentToolOutputSchema, type AgentToolOutput } from "@canopy/contracts";
import { isStaticPng } from "@canopy/domain/plugin-package";
import { desktopError, type DesktopError } from "@canopy/domain/remote-desktop-errors";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { desktopRecovery } from "../agent-tools-mcp/desktop-recovery.ts";
import type { AutomationCall } from "../agent-tools-mcp/session-policy.ts";
import { z } from "zod";
import { MAX_SCREENSHOT_BYTES } from "./screenshot.ts";
import { agentToolOutputText } from "./text.ts";

const recoveryErrors = {
  click: desktopError.backgroundClick,
  disabled: desktopError.foreground,
  set_value: desktopError.backgroundSetValue,
  locked: desktopError.backgroundLocked,
  scroll: desktopError.inertScroll,
  unsupported: desktopError.unsupportedControl,
};

// Give recovery advice only for confirmed non-delivery. An unsafe retry or
// contradictory evidence of physical input overrides even a familiar error code.
const unsent = z.object({
  ok: z.literal(false),
  error: z.object({
    code: z.string(),
    kind: z.string().optional(),
    details: z
      .object({
        cause: z.string().optional(),
        reason: z.string().optional(),
        kind: z.string().optional(),
        physical_delivery_started: z.literal(false).optional(),
        foreground_effect: z.boolean().optional(),
      })
      .nullish(),
    disposition: z.object({ delivery: z.literal("not_delivered"), retry: z.literal("safe").optional() }),
  }),
});

function diagnostic(name: string, result: CallToolResult | undefined): DesktopError {
  const recovery = desktopRecovery(result);

  if (recovery) return recoveryErrors[recovery];
  const error = unsent.safeParse(result?.structuredContent).data?.error;

  if (!error) return desktopError.uncertain;
  const { code, details } = error;
  const kind = error.kind ?? details?.kind;

  if (code === "PERM_DENIED" || kind === "access_denied") return desktopError.denied;

  if (code === "POLICY_DENIED") return details?.foreground_effect ? desktopError.foreground : desktopError.denied;

  if (kind === "locked" || kind === "locked_window_unavailable" || kind === "screen_locked") return desktopError.locked;

  if (kind === "off_console" || kind === "no_console_session") return desktopError.offConsole;

  if (details?.cause === "exact_window_focus_unconfirmed") return desktopError.focus;

  if (name === "desktop_screenshot" && code === "ACTION_FAILED" && details?.reason === "covered")
    return desktopError.covered;

  if (code === "AMBIGUOUS_TARGET" || details?.cause === "ambiguous_window") return desktopError.ambiguous;

  if (code === "APP_NOT_FOUND") return desktopError.app;

  if (
    code === "WINDOW_NOT_FOUND" ||
    kind === "target_changed" ||
    kind === "window_owner_mismatch" ||
    kind === "empty_window_list"
  )
    return desktopError.window;

  if (kind === "no_accessible_windows") return desktopError.inaccessible;

  if (code === "STALE_REF" || code === "ELEMENT_NOT_FOUND" || code === "SNAPSHOT_NOT_FOUND") return desktopError.stale;

  if (code === "TIMEOUT" || code === "APP_UNRESPONSIVE" || kind === "app_unresponsive") return desktopError.timeout;

  if (code === "INVALID_ARGS") return desktopError.arguments;

  if (code === "ACTION_NOT_SUPPORTED" || code === "PLATFORM_NOT_SUPPORTED") return desktopError.unsupported;

  return desktopError.uncertain;
}

const nativeSuccess = z.strictObject({
  version: z
    .string()
    .regex(/^\d+\.\d+$/)
    .optional(),
  ok: z.literal(true),
  command: z.string().regex(/^[a-z][a-z-]{0,63}$/),
  data: z.union([
    z.object({ error: z.never().optional(), ok: z.literal(true).optional(), success: z.literal(true).optional() }),
    z.array(z.unknown()),
  ]),
});

// Canopy supplies these two managed responses without a native command envelope.
const windows = z.strictObject({
  windows: z.array(z.strictObject({ window_id: z.string(), title: z.string() })).max(2048),
});

const sessionState = z.strictObject({
  ok: z.literal(true),
  data: z.strictObject({ state: z.enum(["on_console", "off_console", "locked", "unknown"]) }),
});

// Native status also contains the local state directory, session identifier and trace settings.
const statusInfo = z.object({
  platform: z.string(),
  version: z.string(),
  supported_surfaces: z.array(z.string()),
  permissions: z.record(z.string(), z.object({ state: z.string() })),
});

function matchesCall(call: AutomationCall, envelope: CallToolResult["structuredContent"], command?: string) {
  if (call.name === "desktop_session_state") return sessionState.safeParse(envelope).success;

  if (call.name === "desktop_background") {
    const action = call.arguments["action"];

    if (action === "windows") return windows.safeParse(envelope).success;

    return !!command && action === command.replaceAll("-", "_");
  }

  return !!command && call.name === "desktop_" + command.replaceAll("-", "_");
}

const metadata = new Set(["iCCP", "iTXt", "tEXt", "zTXt", "eXIf", "tIME", "sBIT", "bKGD"]);

const screenshotInfo = z.strictObject({
  format: z.literal("png"),
  width: z.int().positive(),
  height: z.int().positive(),
  scale_factor: z.number().positive().optional(),
});

/** Strip native screenshot metadata (including macOS color profiles) before validating the remaining PNG. */
function screenshot(encoded: string, { width, height }: z.infer<typeof screenshotInfo>) {
  if (encoded.length > Math.ceil(MAX_SCREENSHOT_BYTES / 3) * 4 || encoded.length % 4 !== 0) return;
  const bytes = Buffer.from(encoded, "base64");

  if (bytes.length > MAX_SCREENSHOT_BYTES || bytes.toString("base64") !== encoded) return;
  const chunks = [bytes.subarray(0, 8)];
  let offset = 8;

  for (let count = 0; offset < bytes.length; count++) {
    if (count >= 1024 || offset + 12 > bytes.length) return;
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const end = offset + bytes.readUInt32BE(offset) + 12;

    if (end > bytes.length || (type === "IEND" && end !== bytes.length)) return;

    if (!metadata.has(type)) chunks.push(bytes.subarray(offset, end));
    offset = end;
  }

  const data = Buffer.concat(chunks);

  if (
    width * height > 32_000_000 ||
    !isStaticPng(data, 8192) ||
    data.readUInt32BE(16) !== width ||
    data.readUInt32BE(20) !== height
  )
    return;

  return data;
}

/** Only the structured success envelope can supply text. MCP text blocks can echo private arguments or native stderr. */
export function remoteDesktopResult(call: AutomationCall, result: CallToolResult | undefined): AgentToolOutput {
  const operation = "mcp";
  const fail = (message: DesktopError) => create(AgentToolOutputSchema, { operation, desktopError: message });
  const envelope = result?.structuredContent;

  if (!result || result.isError || envelope?.["ok"] === false || envelope?.["error"] !== undefined)
    return fail(diagnostic(call.name, result));

  if (!envelope || envelope["success"] === false || result.content.length > 2) return fail(desktopError.malformed);

  const command = nativeSuccess.safeParse(envelope).data?.command;

  if (!matchesCall(call, envelope, command)) return fail(desktopError.malformed);

  const images = result.content.filter((block) => block.type === "image");

  if (images.length && command !== "screenshot") return fail(desktopError.malformed);

  if (command === "screenshot") {
    const image = images[0];
    const info = screenshotInfo.safeParse(envelope["data"]).data;

    if (
      !info ||
      images.length !== 1 ||
      image?.mimeType !== "image/png" ||
      (image.annotations?.audience && !image.annotations.audience.includes("assistant"))
    )
      return fail(desktopError.image);
    const data = screenshot(image.data, info);

    if (!data) return fail(desktopError.image);

    return create(AgentToolOutputSchema, { operation, mimeType: "image/png", data });
  }

  try {
    const body = command === "status" ? { ...envelope, data: statusInfo.parse(envelope["data"]) } : envelope;
    const output = agentToolOutputText(JSON.stringify(body), "", []);

    return create(AgentToolOutputSchema, { operation, ...output });
  } catch {
    return fail(desktopError.malformed);
  }
}
