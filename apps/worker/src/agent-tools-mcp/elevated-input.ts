import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { AutomationCall } from "./session-policy.ts";
import { abortable } from "./protocol.ts";

export const REQUEST_INPUT = "desktop_request_elevated_input";
const END = "desktop_end_elevated_input";
const CLICK = "desktop_elevated_click";
const PRESS = "desktop_elevated_press";
const windowId = z.string().regex(/^w-[1-9][0-9]{0,9}$/);
const target = z.strictObject({ window_id: windowId });

const click = target.extend({
  x: z.int().min(0).max(65535),
  y: z.int().min(0).max(65535),
  button: z.enum(["click", "right", "double"]).default("click"),
});

const press = target.extend({
  combo: z
    .string()
    .regex(/^[a-z0-9]+(?:\+[a-z0-9]+){0,2}$/)
    .max(32),
});

function tool(name: string, description: string, properties: Tool["inputSchema"]["properties"] = {}): Tool {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        window_id: { type: "string", description: "Exact w-… ID from desktop_list_windows." },
        ...properties,
      },
      required: ["window_id", ...Object.keys(properties).filter((key) => key !== "button")],
    },
  };
}

export const elevatedTools = [
  tool(
    REQUEST_INPUT,
    "On Windows, request owner approval and local UAC for shared physical input in one already elevated window when UIPI blocks normal actions. For this turn only, up to 5 minutes. Never retry a denial. Use desktop_screenshot to verify results. End access as soon as done.",
  ),
  tool(
    CLICK,
    "Click in the approved foreground window. Use physical pixels relative to the window's top left. Verify the window screenshot before acting.",
    {
      x: { type: "integer", minimum: 0 },
      y: { type: "integer", minimum: 0 },
      button: { type: "string", enum: ["click", "right", "double"], default: "click" },
    },
  ),
  tool(
    PRESS,
    "Press a lowercase key or shortcut in the approved foreground window, e.g. ctrl+o, alt, down, enter. No text entry or system shortcuts.",
    { combo: { type: "string" } },
  ),
  tool(END, "Stop elevated input for this window immediately."),
];

export interface InputChannel {
  identify(signal: AbortSignal): Promise<{ pid: number; app: string; created: string }>;
  exchange(line: string, signal: AbortSignal): Promise<string>;
  closed: Promise<void>;
  close(): void;
}

type Approval = { id: string; live: () => boolean; finish: () => void };

export type ApproveInput = (call: AutomationCall, signal: AbortSignal, elevationId?: string) => Promise<Approval>;

type Session = {
  target: { window_id: string; pid: number; app: string; created: string };
  approval: Approval;
  deadline: number;
  channel: InputChannel;
  timer: ReturnType<typeof setInterval>;
  stopped: AbortController;
};

function result(text: string, isError = true): CallToolResult {
  return { content: [{ type: "text", text }], isError };
}

/** A bridge can span multiple turns. The native process and its consent never do. */
export class ElevatedInput {
  private session: Session | undefined;
  private busy = false;

  constructor(
    private readonly open: (hwnd: string) => InputChannel,
    private readonly turnId: () => string,
    private readonly approve: ApproveInput,
  ) {}

  close() {
    const current = this.session;

    if (!current) return;
    this.session = undefined;
    clearInterval(current.timer);
    current.stopped.abort();
    current.channel.close();
  }

  private live(session: Session) {
    return this.session === session && session.approval.live() && performance.now() < session.deadline;
  }

  async call(call: AutomationCall, signal: AbortSignal): Promise<CallToolResult> {
    if (this.busy) return result("Another elevated input request is pending.");
    this.busy = true;

    try {
      signal.throwIfAborted();

      if (this.session && !this.live(this.session)) this.close();

      if (call.name === REQUEST_INPUT) return await this.start(target.parse(call.arguments).window_id, signal);
      const current = this.session;

      if (!current) return result("Elevated input is not active. Respect any refusal or stop.");
      const action = command(call);

      if (action.input.window_id !== current.target.window_id) return result("This window was not approved.");

      const bound = { name: call.name, arguments: { ...action.input, ...current.target } };

      if (call.name === END) this.close();
      const actionSignal = call.name === END ? signal : AbortSignal.any([signal, current.stopped.signal]);
      const approval = await this.approve(bound, actionSignal, current.approval.id);

      try {
        signal.throwIfAborted();

        if (call.name === END) return result("Elevated input stopped.", false);

        if (!this.live(current) || !approval.live()) {
          this.close();

          return result("Elevated input expired.");
        }

        const reply = await current.channel.exchange(action.line, actionSignal);

        return result(reply, reply !== "ok");
      } finally {
        approval.finish();
      }
    } catch (error) {
      if (error instanceof z.ZodError) return result("Check the window ID and input arguments.");
      this.close();

      return result(
        "Elevated input stopped or was denied. Check the window and Windows prompt. Do not retry a refusal.",
      );
    } finally {
      this.busy = false;
    }
  }

  private async start(window_id: string, signal: AbortSignal) {
    if (this.session) return result("End the current elevated input session first.");
    const turn = this.turnId();

    if (!turn) return result("Elevated input requires a running turn.");
    const channel = this.open(window_id.slice(2));
    let approval: Approval | undefined;

    try {
      const identified = await channel.identify(signal).catch(() => undefined);

      if (!identified)
        return result(
          "Cannot verify the elevated window. Use a signed Canopy Desktop build and a visible administrator window on this computer.",
        );
      signal.throwIfAborted();

      if (this.turnId() !== turn) return result("The turn ended before approval.");
      const identity = { window_id, ...identified };
      approval = await this.approve({ name: REQUEST_INPUT, arguments: identity }, signal);
      signal.throwIfAborted();

      if (!approval.live()) return result("Approval expired before Windows could prompt.");

      const timer = setInterval(() => {
        if (this.session?.channel === channel && !this.live(this.session)) this.close();
      }, 250);

      const session = {
        target: identity,
        channel,
        approval,
        timer,
        stopped: new AbortController(),
        deadline: performance.now() + 300_000,
      };

      this.session = session;
      void channel.closed.then(() => {
        if (this.session === session) this.close();
      });
      const reply = await abortable(channel.exchange("start", signal), signal);

      if (reply !== "ok" || !this.live(session)) {
        this.close();

        return result("Windows did not start elevated input. Do not retry a refusal.");
      }

      return result(
        "Elevated input active for this window. Use desktop_elevated_click or desktop_elevated_press, then desktop_end_elevated_input.",
        false,
      );
    } finally {
      approval?.finish();

      if (this.session?.channel !== channel) channel.close();
    }
  }
}

function command(call: AutomationCall) {
  if (call.name === CLICK) {
    const input = click.parse(call.arguments);

    return { input, line: [input.button, input.x, input.y].join(" ") };
  }

  if (call.name === PRESS) {
    const input = press.parse(call.arguments);

    return { input, line: "press " + input.combo };
  }

  if (call.name === END) return { input: target.parse(call.arguments), line: "" };
  throw new Error("Unrecognized elevated action");
}
