import { ui } from "@canopy/contracts";
import { Schema } from "effect";
import {
  ToolInputError,
  identifier,
  listPage,
  name,
  nonBlank,
  optional,
  pageFields,
  positiveInt,
  prompt,
  protoFields,
  read,
  unaryTool,
  write,
} from "./tools-definition.ts";

const method = ui.GatewayService.method;

const dateTime = nonBlank(64).annotate({
  format: "date-time",
  description: "RFC 3339 timestamp with a time zone offset.",
});

const cron = nonBlank(256).annotate({ description: "Five-field cron expression." });

const timezone = nonBlank(128).annotate({ description: "IANA time zone. Defaults to UTC." });

function scheduleView(schedule: ui.Schedule) {
  return protoFields(ui.ScheduleSchema, schedule, [
    "id",
    "name",
    "threadId",
    "projectId",
    "target",
    "kind",
    "runAt",
    "cron",
    "timezone",
    "until",
    "maxRuns",
    "runs",
    "nextRunAt",
    "status",
    "missedPolicy",
    "lastTurnId",
    "createdAt",
    "version",
  ]);
}

function oneSchedule(result: { schedule?: ui.Schedule | undefined }) {
  return { schedule: result.schedule ? scheduleView(result.schedule) : null };
}

export const scheduleTools = [
  unaryTool(
    "list_schedules",
    "List schedules, optionally filtered by project or thread. Set includeFinished to include cancelled and completed schedules.",
    method.listSchedules,
    Schema.Struct({
      projectId: optional(identifier),
      threadId: optional(identifier),
      includeFinished: optional(Schema.Boolean),
      ...pageFields,
    }),
    (result, args) => listPage("schedules", result.schedules, args, scheduleView),
    read,
    ({ projectId, threadId, includeFinished }) => ({
      ...(projectId && { projectId }),
      ...(threadId && { threadId }),
      ...(includeFinished && { includeFinished }),
    }),
  ),
  unaryTool(
    "preview_schedule",
    "Preview the next run times for a cron expression in the specified time zone.",
    method.previewSchedule,
    Schema.Struct({ cron, timezone: optional(timezone), count: optional(positiveInt(20)) }),
    (result) => protoFields(ui.PreviewScheduleResponseSchema, result, ["nextRuns"]),
    read,
  ),
  unaryTool(
    "create_schedule",
    "Schedule a message in an existing thread. Use runAt for a single run, or cron for recurring runs. Timezone, until and maxRuns apply to cron schedules.",
    method.createSchedule,
    Schema.Struct({
      threadId: identifier,
      name: optional(name),
      prompt,
      runAt: optional(dateTime),
      cron: optional(cron),
      timezone: optional(timezone),
      until: optional(dateTime),
      maxRuns: optional(positiveInt(2_147_483_647)),
      missedPolicy: optional(Schema.Literals(["run_once", "skip"])),
    }),
    oneSchedule,
    write,
    (args) => {
      if (Boolean(args.runAt) === Boolean(args.cron)) throw new ToolInputError("Set exactly one of runAt and cron.");

      if (args.runAt && (args.timezone || args.until || args.maxRuns))
        throw new ToolInputError("Timezone, until and maxRuns apply to cron schedules.");

      return args;
    },
  ),
  unaryTool(
    "set_schedule_status",
    "Pause, resume or cancel a schedule. Use active to resume a paused schedule.",
    method.setScheduleStatus,
    Schema.Struct({ scheduleId: identifier, status: Schema.Literals(["active", "paused", "cancelled"]) }),
    oneSchedule,
    { destructiveHint: true, idempotentHint: true },
  ),
];
