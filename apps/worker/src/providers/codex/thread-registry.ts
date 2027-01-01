import { confirmsVoicePermissions, voicePolicy } from "./permissions.ts";
import { localReadScope } from "./advisor-permissions.ts";
import { shellScope } from "./shell-access.ts";
import type { v2 } from "@canopy/codex-protocol";
import type { Mention, ThreadSpec } from "@canopy/contracts";
import { Semaphore } from "effect";
import type { ThreadEventInit } from "../../journal/index.ts";
import { CodexEventMapper } from "./mapping.ts";
import { RolloutTail } from "./rollout.ts";

import type { BoundTurn, Entry, FinishedTurn, CodexThreadContext } from "./thread-types.ts";
import type { SandboxEvidence } from "./sandbox-profile.ts";
import { TurnStartPublication } from "./turn-start-publication.ts";

export function registerThread(
  ctx: CodexThreadContext,
  spec: ThreadSpec,
  response: v2.ThreadStartResponse | v2.ThreadResumeResponse | v2.ThreadForkResponse,
  sandboxProfile: SandboxEvidence | undefined,
  advisorPolicy: Entry["advisorPolicy"],
): Entry {
  const { id: codexId, path: rolloutPath } = response.thread;
  const { byPlatform, byCodex } = ctx;
  const platformId = spec.threadId;
  const activeTurns = new Map<string, BoundTurn>();
  const finishedTurns = new Map<string, FinishedTurn>();
  const platformToCodex = new Map<string, string>();
  const turn = (id: string) => activeTurns.get(id) ?? finishedTurns.get(id);
  const platformTurn = (id: string) => turn(id)?.platformId;

  const bind = (id: string, turnId: string, command: boolean) => {
    // Codex can attach a start to an existing turn. Preserve its publication, interruption and ended state.
    const known = turn(id);

    if (known) {
      known.platformId = turnId;
      known.command = command;
    } else activeTurns.set(id, { platformId: turnId, command });

    platformToCodex.set(turnId, id);
  };

  const mapper = new CodexEventMapper({
    pricing: ctx.options.pricing,
    providerBindingId: spec.providerBindingId,
    turnId: platformTurn,
    startTurn: (codexTurn) => {
      const known = platformTurn(codexTurn);

      if (known) return known;
      const providerTurn = Bun.randomUUIDv7(); // e.g. goal continuation started by Codex
      bind(codexTurn, providerTurn, false);

      return providerTurn;
    },
    isCommandTurn: (codexTurn) => turn(codexTurn)?.command === true,
    interruptRequested: (codexTurn) => turn(codexTurn)?.interrupting === true,
  });

  const rollout = rolloutPath ? { tail: new RolloutTail(rolloutPath), ended: new Set<string>() } : undefined;

  const entry: Entry = {
    advisorPolicy,
    ...((sandboxProfile || confirmsVoicePermissions(spec.permissionMode, response)) && {
      voicePolicy: voicePolicy(spec),
    }),
    builtinReadScope: localReadScope(spec.cwd, response),
    shellScope: shellScope(ctx, spec, response),
    // A native goal can start a turn after loading the session, before any platform turn/start.
    ...ctx.mediaForModel?.(response.model || spec.model),
    serviceTier: spec.serviceTier || "default",
    sandboxProfile,
    platformId,
    cwd: spec.cwd,
    codexId,
    mapper,
    pendingTurns: new Set(),
    pendingNotifications: [],
    turnStartPublication: new TurnStartPublication(turn),
    recording: Semaphore.makeUnsafe(1),
    recordingNotifications: false,
    activeTurns,
    finishedTurns,
    platformToCodex,
    platformTurn,
    bindCommandTurn: (id, turnId) => bind(id, turnId, true),
    finishTurn(id) {
      if (finishedTurns.has(id)) return;
      finishedTurns.set(id, activeTurns.get(id) ?? {});
      activeTurns.delete(id);
      rollout?.ended.delete(id);

      if (!activeTurns.size) ctx.connectorMcp?.releaseIdle(platformId);
    },
    rollout,
    steered: new Set(),
    mentions: new Map(),
    completedMentions: new Set(),
    rolloutPath,
  };

  byPlatform.set(platformId, entry);
  byCodex.set(codexId, entry);
  ctx.projectSecrets?.bind(platformId, codexId, ctx.journal);

  return entry;
}

/**
 * Codex echoes the input as a userMessage item with the platform's client id; the transcript keeps its mentions so the
 * UI shows them as chips. The echo's text is the input text the ranges point into: Codex joins split text parts
 * (placed images or recordings between them) with line breaks, so the text as sent replaces it.
 */
export function withUserMentions(
  init: ThreadEventInit,
  mentions: ReadonlyMap<string, { readonly text: string; readonly mentions: readonly Mention[] }>,
  completed?: ReadonlySet<string>,
): ThreadEventInit {
  const body = init.body;

  if (body?.case !== "itemStarted" && body?.case !== "itemCompleted") return init;
  const content = body.value?.item?.content;

  if (content?.case !== "userMessage" || !content.value?.clientId) return init;

  // Keep the native notification in the raw timeline without overwriting the durable echo.
  if (completed?.has(content.value.clientId)) return { ...init, body: { case: undefined } };
  const found = mentions.get(content.value.clientId);

  if (!found) return init;

  const enriched = structuredClone(init);
  const updated = enriched.body;

  if (updated?.case === "itemStarted" || updated?.case === "itemCompleted") {
    const user = updated.value.item?.content;

    if (user?.case === "userMessage") {
      user.value.text = found.text;
      user.value.mentions = [...found.mentions];
    }
  }

  return enriched;
}
