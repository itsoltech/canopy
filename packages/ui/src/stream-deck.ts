import * as z from "zod/mini";

// Both programs ship independently. The file name selects the local protocol version.
export const deckSessionFile = "stream-deck-v1.json";

export const deckSession = z.object({
  port: z.int().check(z.minimum(1), z.maximum(65535)),
  key: z.string().check(z.regex(/^[a-f0-9]{64}$/)),
});

export const deckActivities = ["working", "approval", "answer", "completed", "failed"] as const;
export const deckProviders = ["claude", "codex", "grok", "antigravity"] as const;
export const deckViews = ["show", "new", "commands", "decisions", "automations", "activity"] as const;

export const deckCommand = z.enum([
  ...deckViews,
  ...deckActivities,
  "workers",
  "limits",
  "usage",
  "snapshot",
  "metrics",
]);

export type DeckCommand = z.infer<typeof deckCommand>;

const count = z.int().check(z.nonnegative());
const percentage = z.nullable(z.number().check(z.nonnegative(), z.maximum(100)));

// Only numerical aggregates cross the process boundary. Never relay arbitrary renderer JSON.
export const deckSnapshot = z.object({
  activity: z.record(z.enum(deckActivities), count),
  workers: count,
  online: count,
  limits: z.record(z.enum(deckProviders), percentage),
  tokens: z.nullable(count),
  cost: z.nullable(z.number().check(z.nonnegative())),
});

export type DeckSnapshot = z.infer<typeof deckSnapshot>;

export type DeckReply = DeckSnapshot | boolean | null;
