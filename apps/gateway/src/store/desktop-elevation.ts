import { AgentTool } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain/json";
import { Schema } from "effect";

const REQUEST = "desktop_request_elevated_input";
const END = "desktop_end_elevated_input";
const ACTIONS = new Set(["desktop_elevated_click", "desktop_elevated_press", END]);
export const DESKTOP_ELEVATION_PERMISSION = `agent-desktop · ${REQUEST}`;

const target = Schema.Struct({
  window_id: Schema.String.check(Schema.isPattern(/^w-[1-9][0-9]{0,9}$/)),
  app: Schema.String.check(
    Schema.isPattern(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>:"/\\|?*]{1,255}$/u),
    Schema.isPattern(/\S/u),
  ),
  pid: Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 0xffffffff })),
  created: Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,19}$/)),
});

type Target = typeof target.Type;

export interface DesktopElevation {
  readonly target: Target;
  readonly expires: number;
  readonly scoped: boolean;
}

export interface ElevatedAction {
  readonly kind: "end" | "action";
  readonly target: Target;
  readonly id: string;
}

export function desktopElevation(
  args: { tool: AgentTool; name: string; elevationId?: string },
  input: JsonObject,
): { kind: "request"; target: Target; description: string } | ElevatedAction | undefined {
  const request = args.name === REQUEST;

  if (!request && !ACTIONS.has(args.name)) {
    if (args.elevationId !== undefined) throw new Error("Unexpected desktop elevation ID");

    return;
  }

  if (args.tool !== AgentTool.DESKTOP || "elevationId" in input) throw new Error("Invalid desktop elevation envelope");
  const parsed = Schema.decodeUnknownSync(target)(input, { onExcessProperty: request ? "error" : "ignore" });

  if (BigInt(parsed.created) > 0xffffffffffffffffn) throw new Error("Invalid process creation time");

  if (request) {
    if (args.elevationId !== undefined) throw new Error("Unexpected desktop elevation ID");

    return {
      kind: "request",
      target: parsed,
      description:
        `The agent wants to control “${parsed.app}” (PID ${parsed.pid}) as administrator. ` +
        "The agent shares your mouse and keyboard. Shortcuts and focus changes can affect other apps. " +
        "Each connection lasts up to 5 minutes. Confirm the Windows UAC prompt on that computer. " +
        "Click Stop on the Windows desktop to end the connection.",
    };
  }

  if (!args.elevationId) throw new Error("Missing desktop elevation ID");

  return { kind: args.name === END ? "end" : "action", target: parsed, id: args.elevationId };
}

export function matchesDesktopElevation(grant: DesktopElevation | undefined, input: Target): boolean {
  return (
    !!grant &&
    grant.expires > Date.now() &&
    grant.target.window_id === input.window_id &&
    grant.target.pid === input.pid &&
    grant.target.app === input.app &&
    grant.target.created === input.created
  );
}
