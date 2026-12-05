import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { completeRoomCheck } from "../bot-rooms/execution.ts";
import { findingsOnly, finishPacket, groundedAmendment, type FinishDecision } from "./assessment.ts";
import { finishPolicy } from "./policy.ts";
import { finishSource, publishFinish, verifyFinish } from "./sources.ts";
import { finishModes, type FinishRow, type FinishSource } from "./types.ts";

export function currentFinish(sql: SqlClient.SqlClient, job: FinishRow, state: string) {
  return Effect.gen(function* () {
    const [active] = yield* sql<FinishRow>`SELECT * FROM finish_checks WHERE id=${job.id}
      AND state=${state} AND deadline_ms>${Date.now()}`;

    if (!active) return;

    const policy = yield* finishPolicy(
      sql,
      job.owner_user_id,
      job.kind === "thread" ? "project" : job.kind,
      job.scope_id,
    );

    if (finishModes.indexOf(policy.effectiveMode) < finishModes.indexOf(job.mode)) return;
    const source: FinishSource | undefined = yield* finishSource(sql, job);

    if (!source || (source.deadlineMs !== undefined && source.deadlineMs <= Date.now())) return;
    const packet = finishPacket(source);

    if (active.digest && active.digest !== packet.digest) return;

    return { active, source, packet };
  });
}

/** Release only an outstanding hold. A closed panel remains frozen; release never creates another check. */
export function releaseFinishRoom(sql: SqlClient.SqlClient, job: FinishRow) {
  return Effect.gen(function* () {
    if (job.kind !== "room") return;

    const [hold] = yield* sql`SELECT 1 FROM bot_room_jobs j JOIN bot_rooms r ON r.id=j.room_id
      WHERE j.id=${job.source_id} AND j.status='checking' AND r.owner_user_id=${job.owner_user_id}`;

    if (hold) yield* completeRoomCheck(job.owner_user_id, job.source_id);
  });
}

export function finishUnknown(sql: SqlClient.SqlClient, job: FinishRow, reason: string) {
  return Effect.gen(function* () {
    yield* sql`UPDATE finish_checks SET state='finished',verdict='unknown',decision=${reason},
      elapsed_ms=max(0,${Date.now()}-created_ms) WHERE id=${job.id} AND state IN ('checking','queued','reacting')`;
    yield* releaseFinishRoom(sql, job);
  });
}

const unavailable = { verdict: "unknown", evidenceIds: [], gap: "", requirement: "", suggestedAction: "none" } as const;

export function settleFinish(sql: SqlClient.SqlClient, job: FinishRow, candidate: FinishDecision) {
  return Effect.gen(function* () {
    const current = yield* currentFinish(sql, job, "checking");

    if (!current) {
      yield* finishUnknown(sql, job, "superseded");

      return;
    }

    const { source, packet, active } = current;

    const receiptRead =
      source.blocked === "unknown" &&
      job.kind === "bot" &&
      job.mode === "continue" &&
      candidate.verdict === "continue" &&
      candidate.suggestedAction === "verify_result" &&
      candidate.evidenceIds.length === 1 &&
      packet.evidence.some((e) => e.id === candidate.evidenceIds[0] && e.verify && e.uncertain);

    const decision =
      source.blocked && !receiptRead
        ? { ...unavailable, verdict: source.blocked }
        : ["waiting", "needs_user", "blocked"].includes(candidate.verdict)
          ? unavailable
          : candidate;

    const ids: readonly string[] = decision.evidenceIds;
    const facts = packet.evidence.filter((e) => ids.includes(e.id));

    const canReact =
      decision.verdict === "continue" &&
      !active.reaction &&
      !findingsOnly(source.request) &&
      (job.mode === "correct" || job.mode === "continue");

    const action = decision.suggestedAction;
    let text = "";
    let outcome: string = decision.verdict === "continue" ? "finding" : decision.verdict;
    let external: string | undefined;

    if (job.mode === "shadow") outcome = "shadow";
    else if (
      canReact &&
      job.mode === "continue" &&
      facts.length === 1 &&
      action === "complete_step" &&
      facts[0]?.complete &&
      job.kind === "thread"
    ) {
      external = facts[0].id;
      outcome = "checking_step";
    } else if (
      canReact &&
      job.mode === "continue" &&
      facts.length === 1 &&
      facts[0]?.verify &&
      action === "verify_result"
    ) {
      text = (yield* verifyFinish(sql, job, facts[0].id)) ?? "";

      if (text) outcome = "verified";
    } else if (
      canReact &&
      job.mode === "correct" &&
      facts.length === 1 &&
      facts[0] &&
      ((action === "verify_result" && facts[0].verify) || (action === "complete_step" && facts[0].complete))
    ) {
      text =
        action === "complete_step"
          ? `The requested verification was not confirmed. ${facts[0].text}`
          : `Recorded result: ${facts[0].text}`;
      outcome = "corrected";
    } else if (canReact && action === "amend_text") {
      text = groundedAmendment(packet, decision) ?? "";

      if (text) outcome = "corrected";
    }

    const reaction = external ? "complete_step" : text ? action : active.reaction;

    const [reserved] =
      yield* sql`UPDATE finish_checks SET state=${external ? "reacting" : "finished"},verdict=${decision.verdict},
      requirement=${job.mode === "shadow" ? "" : decision.requirement},gap=${job.mode === "shadow" ? "" : decision.gap},evidence_ids=${JSON.stringify(ids)},
      decision=${outcome},suggested_action=${action},reaction=${reaction},elapsed_ms=max(0,${Date.now()}-created_ms)
      WHERE id=${job.id} AND state='checking' AND reaction=${active.reaction} RETURNING id`;

    if (!reserved) return;

    const finding =
      !active.reaction && !text && !external && job.kind === "thread" && job.mode !== "shadow" && outcome === "finding";

    const notice = text || finding ? yield* publishFinish(sql, job, text || decision.gap) : undefined;

    if (job.kind === "thread" && (text || finding) && !notice) {
      yield* sql`UPDATE finish_checks SET verdict='unknown',decision='superseded',gap='',requirement=''
        WHERE id=${job.id} AND state='finished'`;
    }

    if (!external) yield* releaseFinishRoom(sql, job);

    return { external, notice };
  });
}
