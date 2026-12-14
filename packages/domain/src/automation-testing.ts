import { Option, Schema } from "effect";
import { fieldsFor, sample } from "./automation-choices.ts";
import { emptyEvent, eventFields, flowPath, type FlowEvent, type FlowGraph, type Trigger } from "./automations.ts";

export type Scenario = { name: string; eventJson: string; expectedPath: string };

export const scenarioLimit = 20;
export const jsonLimit = 65_536;

const eventRecord = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Null]),
);

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(eventRecord));

export function scenarioInputs(trigger: Trigger) {
  return fieldsFor(trigger).filter(({ value }) => {
    if (value === "event" || value === "provider") return false;

    if (value === "key" && trigger.kind === "thread") return false;

    return value !== "status" || trigger.kind !== "pull";
  });
}

// Never copy extra properties (in particular the internal sourceKey) into a test.
export function normalizeEvent(trigger: Trigger, values: FlowEvent): FlowEvent {
  const identity = sample(trigger);
  const event = emptyEvent(trigger.kind === "cron" && values.event === "manual" ? "manual" : identity.event);
  event.provider = identity.provider;

  for (const { value } of scenarioInputs(trigger)) event[value] = values[value];

  if (trigger.kind === "thread") event.key = event.threadId;

  if (trigger.kind === "pull") event.status = event.state;

  return event;
}

export function eventJson(trigger: Trigger, values: FlowEvent) {
  const event = normalizeEvent(trigger, values);
  const keys = ["event", ...(event.provider ? ["provider"] : []), ...scenarioInputs(trigger).map((f) => f.value)];

  return JSON.stringify(event, keys, 2);
}

export function inputLimit(key: string) {
  if (key === "description") return 16_000;

  if (key === "url") return 2048;

  return 1024;
}

function checkLength(key: string, value: string) {
  const limit = inputLimit(key);

  if (value.length > limit) throw new Error("Use up to " + limit + " characters for " + key + ".");

  if (value.includes("\0")) throw new Error("Remove null characters from the test data.");
}

export function parseEvent(trigger: Trigger, json: string): FlowEvent {
  if (json.length > jsonLimit) throw new Error("Use up to 65,536 characters of JSON.");
  const record = Option.getOrUndefined(decode(json));

  if (!record || !Object.keys(record).length)
    throw new Error("Use one JSON object with fields like the example. Nested objects and arrays aren’t supported.");
  const values = emptyEvent(sample(trigger).event);
  const allowed = fieldsFor(trigger).map((f) => f.value);

  for (const [key, raw] of Object.entries(record)) {
    const field = allowed.find((f) => f === key);

    if (!field) throw new Error("Remove unsupported fields. Available fields are " + allowed.join(", ") + ".");
    const value = String(raw ?? "");
    checkLength(field, value);
    values[field] = value;
  }

  if (trigger.kind === "thread" && record["threadId"] === undefined) values.threadId = values.key;

  if (trigger.kind === "pull" && record["state"] === undefined) values.state = values.status;
  const result = normalizeEvent(trigger, values);

  for (const key of ["event", "provider", "key", "status"] as const) {
    if (record[key] !== undefined && values[key] !== result[key])
      throw new Error("Check " + key + ". It doesn’t match the trigger or related fields.");
  }

  return result;
}

export function parseSamples(trigger: Trigger, data: readonly string[]) {
  const rows = data.flatMap((json) => {
    try {
      return [parseEvent(trigger, json)];
    } catch {
      // One oversized record must not hide the rest of the project.
      return [];
    }
  });

  return { rows, skipped: rows.length < data.length };
}

export function sampleDetail(event: FlowEvent) {
  const state = event.provider === "canopy" ? event.state : event.status || event.state;

  return [event.branch, state, event.priority].filter(Boolean).join(" · ");
}

export function sampleLabel(event: FlowEvent) {
  if (event.provider === "canopy") return event.title || event.threadId || event.event;

  const key = event.provider === "github" && event.key.startsWith("#") ? event.repository + event.key : event.key;

  return [key, event.title].filter(Boolean).join(" · ") || event.event;
}

function signature(flow: FlowGraph, event: FlowEvent) {
  return flowPath(flow, event)
    .map(({ id, step, port }) => [id, step.kind, port].join("."))
    .join("/");
}

export function captureScenario(name: string, flow: FlowGraph, trigger: Trigger, values: FlowEvent): Scenario {
  const json = eventJson(trigger, values);
  const event = parseEvent(trigger, json);
  const scenario = { name: name.trim(), eventJson: json, expectedPath: signature(flow, event) };
  validateScenario(scenario);

  return scenario;
}

export function evaluateScenario(
  scenario: Scenario,
  flow: FlowGraph,
  trigger: Trigger,
): "match" | "changed" | "incompatible" {
  try {
    const current = signature(flow, parseEvent(trigger, scenario.eventJson));

    return current === scenario.expectedPath ? "match" : "changed";
  } catch {
    return "incompatible";
  }
}

// A workflow can change after capture. Keep older scenarios editable/deletable
// without requiring them to match the currently saved graph.
export function validateScenario(scenario: Scenario) {
  const { name, eventJson: json, expectedPath } = scenario;

  if (!name.trim() || name.length > 80 || /\p{Cc}/u.test(name))
    throw new Error("Use a scenario name with 1 to 80 characters on one line.");
  const parts = expectedPath.split("/");

  if (
    parts.length > 40 ||
    !parts.every((part) =>
      /^[\w-]{1,64}\.(?:(?:manual|cron|pull|issue|thread|message|rename|archive|restore|create)\.next|condition\.(?:yes|no))$/.test(
        part,
      ),
    )
  )
    throw new Error("Preview the steps before saving the scenario.");
  const record = json.length <= jsonLimit && Option.getOrUndefined(decode(json));

  if (!record || !record["event"]) throw new Error("Check the scenario JSON.");

  for (const [key, value] of Object.entries(record)) {
    if (!eventFields.some((field) => field === key)) throw new Error("Use only workflow event fields.");
    checkLength(key, String(value ?? ""));
  }
}
