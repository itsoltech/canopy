import { turnRows } from "./turn-record.ts";
import { threadRows } from "./thread-record.ts";
import { turnLocalProfile, placementThreadColumns } from "./thread-placement-query.ts";
import { rowLock } from "./storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound } from "./errors.ts";
import type { ThreadRow, TurnRow } from "./rows.ts";
import { rewindBoundaries } from "./rewind-boundaries.ts";

export const currentRewindBinding = (
  thread: Pick<ThreadRow, "provider_binding_id" | "provider" | "provider_profile_id" | "settings">,
) => ({
  generation: thread.provider_binding_id ?? "",
  provider: thread.provider,
  profileId: thread.provider_profile_id || "native",
  model: thread.settings.model ?? "",
  effort: thread.settings.effort ?? "",
  serviceTier: thread.settings.serviceTier ?? "",
});

/** Called under the thread admission lock, also for previews. Inherited turns belong to another thread. */
export const rewindTarget = (
  sql: SqlClient.SqlClient,
  owner: string,
  threadId: string,
  turnId: string,
  supportsBefore: boolean,
) =>
  Effect.gen(function* () {
    const thread = (yield* sql<ThreadRow>`SELECT ${placementThreadColumns(sql)} FROM threads s WHERE id=${threadId}
      AND owner_user_id=${owner} AND deleted_at IS NULL AND archived_at IS NULL ${rowLock(sql, sql`FOR UPDATE`)}`.pipe(
      threadRows(sql),
    ))[0];

    if (!thread) return yield* Effect.fail(new NotFound("thread not found"));

    if (thread.runtime !== "worker" || thread.origin === "agent" || thread.remote_parent_ref || thread.schedule_id)
      return yield* Effect.fail(new Invalid("Edit from here is not available for automated threads."));

    // A checkpoint belongs to the turn being edited, even when its conversation prefix comes from a fork.
    // Compare actual starts, not queue slots. A conversation rewind can hide the switch without undoing it.
    const [target] = yield* sql<TurnRow & { before_worktree_switch: boolean; author_user_id: string | null }>`
      SELECT u.*, u.provider='claude' AND EXISTS (
        SELECT 1 FROM turns s WHERE s.thread_id=u.thread_id AND s.worktree_switch_source_cwd IS NOT NULL
          AND (s.first_seq IS NULL OR u.first_seq IS NULL OR s.first_seq>=u.first_seq)
      ) AS before_worktree_switch FROM turns u WHERE u.id=${turnId} AND u.thread_id=${threadId}`.pipe(turnRows(sql));

    if (thread.provider !== "codex" && thread.provider !== "claude") {
      if (target?.provider === "codex" || target?.provider === "claude")
        return yield* Effect.fail(
          new Invalid("Undo cannot reopen the active provider session. Fork from this message instead."),
        );

      return yield* Effect.fail(new Invalid("Edit from here is not available for this agent."));
    }

    if (!thread.provider_thread_id || !thread.worker_id)
      return yield* Effect.fail(new Invalid("Wait for the agent to finish creating this thread."));

    if (!target || target.trigger !== "user" || target.rewind_id || target.withdrawn || !target.started_at)
      return yield* Effect.fail(new Invalid("Choose a sent message of your own in this thread."));

    if (target.input.shellCommand !== undefined)
      return yield* Effect.fail(new Invalid("Shell commands cannot be edited from history."));

    yield* rewindBoundaries(sql, threadId, target.ordinal);

    const suffix = yield* sql<TurnRow>`SELECT * FROM turns WHERE thread_id=${threadId}
      AND ordinal>=${target.ordinal} AND rewind_id IS NULL ORDER BY ordinal`.pipe(turnRows(sql));

    let previous = (yield* sql<TurnRow>`SELECT * FROM turns WHERE thread_id=${threadId}
      AND ordinal<${target.ordinal} AND rewind_id IS NULL AND started_at IS NOT NULL ORDER BY ordinal DESC LIMIT 1`.pipe(
      turnRows(sql),
    ))[0];

    if (!previous && thread.fork_after_turn_id)
      previous = (yield* sql<TurnRow>`SELECT * FROM turns WHERE id=${thread.fork_after_turn_id}`.pipe(
        turnRows(sql),
      ))[0];

    const prefix = previous ?? target;

    const [profiles] = yield* sql<{ prefix: string | null; checkpoint: string | null }>`SELECT
      ${turnLocalProfile(sql, sql`p`, sql`${thread.worker_id}`)} AS prefix,
      ${turnLocalProfile(sql, sql`c`, sql`${thread.worker_id}`)} AS checkpoint
      FROM turns p, turns c WHERE p.id=${prefix.id} AND c.id=${target.id}`;

    const profileId = profiles?.prefix;
    const provider = prefix.provider;

    if (!provider || !profileId || !prefix.provider_session_id)
      return yield* Effect.fail(new Invalid("The agent did not record the session for this rewind point."));

    if (provider !== "codex" && provider !== "claude")
      return yield* Effect.fail(new Invalid("The provider of the previous message cannot fork this session."));

    const sourceBinding = currentRewindBinding(thread);

    const currentProfile = provider === sourceBinding.provider && profileId === sourceBinding.profileId;

    const replacementBinding = currentProfile
      ? sourceBinding
      : {
          generation: "",
          provider,
          profileId,
          model: prefix.model ?? "",
          effort: prefix.effort ?? "",
          serviceTier: prefix.service_tier ?? "",
        };

    const matchingCheckpoint = target.provider === provider && profiles?.checkpoint === profileId;

    // A missing end reference says nothing about delivery. Only the worker can locate the
    // stopped input in this exact session, after fencing starts. Never skip a retained turn.
    let beforeProviderTurnRef = "";

    if (previous && !previous.provider_turn_ref) {
      const stopped = target.status === "interrupted" && target.interrupt_source === "user";

      const sameSession =
        matchingCheckpoint &&
        previous.thread_id === thread.id &&
        currentProfile &&
        previous.provider_session_id === thread.provider_thread_id &&
        target.provider_session_id === thread.provider_thread_id;

      const ownInput = target.author_user_id === thread.owner_user_id && target.input.humanAuthored !== false;

      if (provider === "claude" && stopped && ownInput && sameSession && suffix.length === 1)
        beforeProviderTurnRef = target.id;

      if (!beforeProviderTurnRef)
        return yield* Effect.fail(
          new Invalid("The agent did not record this rewind point. Choose an earlier message."),
        );

      if (!supportsBefore) return yield* Effect.fail(new Invalid("Update this thread's worker to use Edit from here."));
    }

    const tasks =
      (yield* sql<{ count: number }>`SELECT CAST(count(*) AS integer) AS count FROM thread_items
      WHERE thread_id=${threadId} AND type='background_task' AND status='in_progress'`)[0]?.count ?? 0;

    return {
      thread,
      target,
      previous,
      beforeProviderTurnRef,
      sourceBinding,
      replacementBinding,
      prefixSessionId: prefix.provider_session_id,
      suffix,
      tasks,
      filesUnavailable: !matchingCheckpoint
        ? "The file checkpoint and conversation prefix belong to different provider profiles."
        : provider !== "claude" || beforeProviderTurnRef
          ? "Files stay as they are."
          : target.before_worktree_switch
            ? "The thread switched worktrees after this message started."
            : "",
      running: suffix.some((turn) => turn.status === "running" || turn.status === "queued"),
    };
  });

export type RewindTarget = Effect.Success<ReturnType<typeof rewindTarget>>;
