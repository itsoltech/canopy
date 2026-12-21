import { create } from "@bufbuild/protobuf";
import { AgentTool, RunAgentToolSchema } from "@canopy/contracts";
import { isEntityId } from "@canopy/domain/computers";
import type { JsonObject } from "@canopy/domain/json";
import { desktopFields, desktopOperations } from "@canopy/domain/remote-desktop-tools";
import { Schema } from "effect";
import { Invalid } from "./store/errors.ts";

const optionalString = Schema.optionalKey(Schema.String);

const valid = Schema.is(
  Schema.Struct({
    worker_id: Schema.String,
    operation: Schema.String,
    app: optionalString,
    window_id: optionalString,
    target: optionalString,
    value: optionalString,
  }),
);

export function desktopCommand(session: string, args: JsonObject, catalog: "list_workers" | "list_desktops") {
  if (
    !valid(args) ||
    Object.keys(args).some((key) => !Object.hasOwn(desktopFields, key)) ||
    !desktopOperations.includes(args.operation)
  )
    throw new Invalid(
      "Choose a supported desktop operation. Use only worker_id, operation, app, window_id, target and value.",
    );
  const { worker_id: worker, operation, app = "", window_id: windowId = "", target = "", value = "" } = args;

  if (!isEntityId(worker)) throw new Invalid(`Copy the computer’s id from ${catalog}.`);

  for (const field of [app, windowId, target, value]) {
    if (field.length > 16384 || field.includes("\0")) throw new Invalid("Invalid desktop argument.");
  }

  const ref = ["click", "type", "fill"].includes(operation);

  if (ref && (app || windowId || !/^@[^\s:]+:e\d+$/.test(target)))
    throw new Invalid("Copy the qualified target ref from a snapshot. Omit app and window_id.");

  if (
    !ref &&
    (!app.trim() ||
      app.startsWith("-") ||
      target ||
      windowId.startsWith("-") ||
      (windowId && ["open", "close"].includes(operation)))
  )
    throw new Invalid("Specify the app. Use window_id only for snapshot, screenshot or press.");

  if (
    ["press", "type", "fill"].includes(operation) !== (args.value !== undefined) ||
    (operation === "press" && (!value.trim() || value.startsWith("-")))
  )
    throw new Invalid("Specify value only for press, type or fill.");

  return {
    worker,
    operation: create(RunAgentToolSchema, {
      tool: AgentTool.DESKTOP,
      session,
      operation,
      app,
      windowId,
      target,
      value,
    }),
  };
}
