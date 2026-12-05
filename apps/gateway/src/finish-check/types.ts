import type { Provider } from "@canopy/contracts";

export const finishModes = ["off", "shadow", "findings", "correct", "continue"] as const;

export type FinishMode = (typeof finishModes)[number];

export type FinishScope = "project" | "room" | "bot";

export interface FinishEvidence {
  id: string;
  text: string;
  verify?: boolean;
  uncertain?: boolean;
  complete?: boolean;
}

export interface FinishSource {
  workerId: string;
  provider: Provider;
  profileId: string;
  model: string;
  request: string;
  context?: string;
  answer: string;
  revision: string;
  evidence: readonly FinishEvidence[];
  partial?: boolean;
  blocked?: "waiting" | "needs_user" | "unknown";
  deadlineMs?: number;
}

export interface FinishKey {
  owner: string;
  kind: "bot" | "room" | "thread";
  scopeId: string;
  projectId?: string;
  sourceId: string;
  actorId: string;
}

export interface FinishRow {
  id: string;
  owner_user_id: string;
  kind: FinishKey["kind"];
  source_id: string;
  actor_id: string;
  scope_id: string;
  project_id: string | null;
  mode: FinishMode;
  created_ms: number;
  deadline_ms: number;
  digest: string;
  state: string;
  reaction: string;
}
