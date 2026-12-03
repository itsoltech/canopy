import type { ThreadSpec } from "@canopy/contracts";
import { Schema } from "effect";
import type { Journal } from "../../journal/index.ts";

const checkpoint = {
  provider: "grok",
  key: "checkpoint",
  scope: ["threadId", "profileId", "sessionId"] as const,
  codec: Schema.String,
};

export const rememberGrokSession = (j: Journal["Service"], spec: ThreadSpec, sessionId: string, value: string) =>
  j.providerState.set(checkpoint, [spec.threadId, spec.providerProfileId || "native", sessionId], value);

export const grokSessionCheckpoint = (j: Journal["Service"], threadId: string, profileId: string, sessionId: string) =>
  j.providerState.get(checkpoint, [threadId, profileId || "native", sessionId]);
