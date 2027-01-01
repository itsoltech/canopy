import * as Schema from "effect/Schema";
import { hasCredentials, messageProblem } from "./reuse-message.ts";

const template = Schema.Struct({ id: Schema.String, name: Schema.String, message: Schema.String });

export type SavedTemplate = typeof template.Type;

export const decodeTemplates = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(template)));
export const decodeDismissals = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export function validTemplate({ id, name, message }: SavedTemplate) {
  return !!(id && name.trim() && message.trim() && !hasCredentials(name) && !messageProblem(message));
}
