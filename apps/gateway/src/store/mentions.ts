import { fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { MentionSchema, type Mention } from "@canopy/contracts";

/** Stored in turns.input / turn_steers.input: `mentions` in the message (UI chips), `delivered` in the text the model got. */
export interface StoredMentions {
  readonly mentions?: JsonValue[];
  readonly delivered?: JsonValue[];
}

export function mentionsToJson(mentions: readonly Mention[]): JsonValue[] {
  return mentions.map((m) => toJson(MentionSchema, m));
}

export function mentionsFromJson(json: readonly JsonValue[] | undefined): Mention[] {
  return (json ?? []).flatMap((value) => {
    try {
      return [fromJson(MentionSchema, value, { ignoreUnknownFields: true })];
    } catch {
      return [];
    }
  });
}
