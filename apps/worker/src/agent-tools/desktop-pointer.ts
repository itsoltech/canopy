import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { agentCursor } from "@canopy/domain/design/agent-cursor";
import { z } from "zod";
import type { AutomationCall } from "../agent-tools-mcp/session-policy.ts";
import type { LocalAutomationServer } from "../agent-tools-mcp/stdio.ts";
import type { DesktopCursorSample } from "./desktop-cursor.ts";
import { readDesktopOverlay } from "./desktop-overlay.ts";
import { showMacDesktopPointer } from "./desktop-pointer-macos.ts";
import { DesktopPointerPreferences } from "./desktop-pointer-preferences.ts";
import type { DesktopPointerStyle } from "./desktop-pointer-types.ts";
import { sameDesktopWindow, type WindowIdentity } from "./desktop-window.ts";
import type { ToolEnv } from "./paths.ts";
import { serializeAgentTool } from "./queue.ts";

type NativeCall = Parameters<NonNullable<LocalAutomationServer["managed"]>["call"]>[2];

const enable = "desktop_cursor_overlay_enable";
const disable = "desktop_cursor_overlay_disable";
const color = z.string().regex(/^#[0-9a-f]{6}$/i);

const options = z.strictObject({
  accent: color.default(agentCursor.fill),
  fill: color.optional(),
  rim: color.default(agentCursor.rim),
  size: z.number().min(0.5).max(4).default(1),
  travel_ms: z
    .string()
    .regex(/^\s*\d{1,3}\s*,\s*\d{1,3}\s*$/)
    .default("150,350"),
  no_ripple: z.boolean().default(false),
});

const pointerStyle = options.transform(
  ({ accent, fill, rim, size, travel_ms, no_ripple }, ctx): DesktopPointerStyle => {
    const [travelMinMs = 0, travelMaxMs = 0] = travel_ms.split(",").map(Number);

    if (travelMinMs < 30 || travelMinMs > travelMaxMs || travelMaxMs > 700) {
      ctx.addIssue({ code: "custom", message: "Invalid desktop pointer travel time" });

      return z.NEVER;
    }

    return { accent, fill: fill ?? accent, rim, size, travelMinMs, travelMaxMs, ripple: !no_ripple };
  },
);

const defaultStyle = pointerStyle.parse({});

/** The upstream presentation is global. Advertise the options supported by the window-scoped renderer. */
export function desktopPointerCatalog(tools: Tool[]): Tool[] {
  return tools.map((tool) => {
    if (tool.name === disable)
      return {
        ...tool,
        description: `${tool.description ?? ""} Hides this thread's agent cursor until re-enabled or the Desktop session ends.`,
      };

    if (tool.name !== enable) return tool;

    const properties = Object.fromEntries(
      Object.entries(tool.inputSchema.properties ?? {}).filter(([key]) => Object.hasOwn(options.shape, key)),
    );

    properties["accent"] = { type: "string", description: "Hex color for the macOS pointer and click ring." };
    properties["travel_ms"] = {
      type: "string",
      description: "Short and long travel time in ms, e.g. 150,350 (30–700).",
    };

    return {
      ...tool,
      description: `${tool.description ?? ""} The cursor is visible by default for actions on identified elements. Desktop Preview shows the target, and macOS also draws the cursor over the visible part of its window. Works with physical input off.`,
      inputSchema: { ...tool.inputSchema, properties, additionalProperties: false },
    };
  });
}

const nativeDisabled = z.object({
  ok: z.literal(true),
  command: z.literal("cursor-overlay"),
  data: z.object({ session_id: z.string(), cursor_overlay: z.object({ enabled: z.literal(false) }) }),
});

interface Marker {
  identity: WindowIdentity;
  panel: NonNullable<ReturnType<typeof showMacDesktopPointer>>;
}

export class DesktopPointerPresentation {
  readonly #preferences: DesktopPointerPreferences;
  readonly #markers = new Map<string, Marker>();
  readonly #changes = new Set<{ session: string; controller: AbortController }>();

  constructor(
    dataDir: string,
    private readonly openPanel = showMacDesktopPointer,
  ) {
    this.#preferences = new DesktopPointerPreferences(dataDir);
  }

  settings(session: string) {
    const saved = this.#preferences.get(session);

    return saved === undefined ? defaultStyle : (saved ?? undefined);
  }

  #change<T>(session: string, signal: AbortSignal, apply: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const change = { session, controller: new AbortController() };
    this.#changes.add(change);
    const request = AbortSignal.any([signal, change.controller.signal]);

    // A late native disable must never restore a preference after another toggle or archive.
    return serializeAgentTool(`desktop-pointer:${session}`, () => {
      request.throwIfAborted();

      return apply(request);
    }).finally(() => this.#changes.delete(change));
  }

  async #retireLegacy(session: string, signal: AbortSignal, next: NativeCall, env: ToolEnv): Promise<void> {
    const previous = readDesktopOverlay(session, env);

    if (!previous) return;
    const result = await next({ name: disable, arguments: {} }, signal);

    if (result?.isError || nativeDisabled.safeParse(result?.structuredContent).data?.data.session_id !== session)
      throw new Error("Agent Desktop could not hide its previous system-wide cursor");
    signal.throwIfAborted();

    if (this.#preferences.get(session) === undefined)
      this.#preferences.set(session, { ...defaultStyle, ripple: previous.ripple });
  }

  disableLegacy(session: string, signal: AbortSignal, next: NativeCall, env: ToolEnv): Promise<void> {
    return this.#change(session, signal, (request) => this.#retireLegacy(session, request, next, env));
  }

  configure(
    session: string,
    params: AutomationCall,
    signal: AbortSignal,
    next: NativeCall,
    env: ToolEnv,
  ): Promise<CallToolResult> {
    return this.#change(session, signal, async (request) => {
      await this.#retireLegacy(session, request, next, env);
      request.throwIfAborted();

      return this.#configure(session, params);
    });
  }

  #configure(session: string, params: AutomationCall): CallToolResult {
    const enabled = params.name === enable;
    const style = enabled ? pointerStyle.safeParse(params.arguments).data : undefined;

    if (enabled && !style) {
      const error = {
        code: "INVALID_ARGS",
        message: "Use accent, fill, rim, size, travel_ms or no_ripple. Travel times must be 30–700 ms, shortest first.",
      };

      return {
        isError: true,
        content: [{ type: "text", text: error.message }],
        structuredContent: { ok: false, error },
      };
    }

    this.#preferences.set(session, style ?? null);
    this.hide(session);

    const data = {
      session_id: session,
      cursor_overlay: { enabled },
      desktop: enabled && process.platform === "darwin" ? "visible_target_window" : "off",
      ...(process.platform !== "darwin" && { rendered: false }),
      preview: enabled,
    };

    const response = { ok: true, command: "cursor-overlay", data };

    return { content: [{ type: "text", text: JSON.stringify(response) }], structuredContent: response };
  }

  show(session: string, identity: WindowIdentity, sample?: DesktopCursorSample): void {
    try {
      const style = sample && sameDesktopWindow(identity, sample.identity) && this.settings(session);

      const cursor =
        sample && style
          ? { width: sample.width, height: sample.height, x: sample.x, y: sample.y, click: sample.click, style }
          : undefined;

      const active = this.#markers.get(session);

      if (active && sameDesktopWindow(identity, active.identity)) {
        active.panel.update(cursor);

        return;
      }

      this.clear(session);

      // Only one panel can be adjacent to a window. Hand it to the most recent session.
      for (const [other, marker] of this.#markers) if (marker.identity.id === identity.id) this.clear(other);

      const panel = this.openPanel(identity, cursor);

      if (!panel) return;
      this.#markers.set(session, { identity, panel });
      void panel.closed.then(() => {
        if (this.#markers.get(session)?.panel === panel) this.#markers.delete(session);
      });
    } catch {
      // Presentation failures cannot change the disposition of a native action.
      this.clear(session);
    }
  }

  hide(session: string): void {
    this.#markers.get(session)?.panel.update(null);
  }

  clear(session: string): void {
    this.#markers.get(session)?.panel.close();
    this.#markers.delete(session);
  }

  end(session: string): void {
    for (const change of this.#changes) if (change.session === session) change.controller.abort();
    this.clear(session);
    this.#preferences.clear(session);
  }

  close(): void {
    for (const change of this.#changes) change.controller.abort();

    for (const session of this.#markers.keys()) this.clear(session);
  }
}
