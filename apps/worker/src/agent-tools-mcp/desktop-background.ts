import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { controlRole, qualifiedDesktopRef } from "../agent-tools/desktop-window.ts";

export const BACKGROUND = "desktop_background";
export const LOCKED_USE_OFF = "Locked use is off. Enable Allow use while locked for this Mac in Agent Desktop.";

export const backgroundBinding = z.object({ locked: z.boolean(), controlRole: controlRole.optional() });

export type BackgroundGrant = z.infer<typeof backgroundBinding> & { live: () => boolean };

export type BackgroundRequest =
  | { input: z.infer<typeof backgroundBinding> & { app: string; action: string; window_id?: string; ref_id?: string } }
  | { refusal: CallToolResult };

const app = z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} ._()+-]{0,127}$/u);
const window_id = z.string().regex(/^w-[1-9][0-9]{0,9}$/);
const ref_id = z.string().regex(qualifiedDesktopRef);

export const backgroundArgs = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("windows"), app }),
  z.strictObject({ action: z.literal("snapshot"), app, window_id }),
  z.strictObject({ action: z.literal("click"), app, window_id, ref_id }),
  z.strictObject({
    action: z.literal("set_value"),
    app,
    window_id,
    ref_id,
    value: z
      .string()
      .max(10000)
      .refine((v) => !v.includes("\0")),
  }),
]);

export const backgroundTool: Tool = {
  name: BACKGROUND,
  description:
    "Use macOS Accessibility in an open app. Locked use requires owner opt-in on this Mac and macOS support. Turn permissions apply. " +
    "Use the exact app name and action windows, then snapshot with window_id. Use that snapshot's qualified ref_id for one click or set_value. " +
    "Take a new snapshot after each action and verify the result. Never use for secrets or authentication. " +
    "No screen images, keyboard or physical pointer. Stop on denial.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["app", "action"],
    properties: {
      app: { type: "string", description: "Exact display name of one running Mac app." },
      action: { type: "string", enum: ["windows", "snapshot", "click", "set_value"] },
      window_id: { type: "string", description: "Required except for windows." },
      ref_id: { type: "string", description: "Only for click and set_value. Use @snapshot_id:eN." },
      value: { type: "string", description: "Only for set_value. Replaces the field value.", maxLength: 10000 },
    },
  },
};
