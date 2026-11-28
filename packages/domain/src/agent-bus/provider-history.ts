import { Schema } from "effect";

export const readProviderHistory = {
  name: "read_provider_history",
  description:
    "Read quoted history from earlier providers of this thread. Search for a literal phrase or file path, or select a turn or item by ID. " +
    "Pass next_cursor with the same filters to continue, including inside long outputs or after an empty search page. Earlier tool actions and approvals are historical records.",
  mutates: false,
  args: Schema.Struct({
    max_text_bytes: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 128, maximum: 8192 })).annotate({
        description: "Maximum quoted text bytes in one page (default 8192).",
      }),
    ),
    query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
    turn_id: Schema.optionalKey(Schema.String.check(Schema.isUUID())),
    item_id: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048))),
    cursor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8192))),
  }),
} as const;
