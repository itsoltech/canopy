import { moveTime } from "./move-records.ts";

export { exportBot } from "./move-bot-records.ts";

import { computerQuery } from "./storage.ts";
import { pendingHandoffMove } from "../store/provider-context-binding.ts";
import { ACP_MOVE_BLOCKED } from "../store/errors.ts";
import type { JsonValue } from "@bufbuild/protobuf";

export { exportThread } from "./move-export-thread.ts";

import { Effect } from "effect";

import { MOVE_COLUMNS, moveColumnTypes, type Frozen, type MoveRow, type Sql } from "./move-payload.ts";

import { audit, redirect, transaction } from "./move-state.ts";
import type { ComputerStore } from "./store.ts";

// ------------------------------------------------------------------ what blocks a move

/** Why a thread cannot move now; empty when it can. `family`: the main thread and its side threads. */
export function threadBlocker(sql: Sql, owner: string, family: string[]) {
  return Effect.gen(function* () {
    const busy = yield* computerQuery<{ reason: string }>(
      sql,
      (d) => `SELECT CASE
      WHEN EXISTS (SELECT 1 FROM threads WHERE id IN (${d.set(1)}) AND provider='acp')
        THEN '${ACP_MOVE_BLOCKED}'
      WHEN EXISTS (SELECT 1 FROM threads WHERE id IN (${d.set(1)})
        AND settings->'sandboxProfile' IS NOT NULL AND settings->'sandboxProfile' <> 'null')
        THEN 'Threads with a sandbox profile must stay on their home computer.'
      WHEN EXISTS (SELECT 1 FROM threads WHERE id IN (${d.set(1)}) AND settings->>'agentRole' IS NOT NULL)
        THEN 'Threads with a project agent role must stay on their home computer.'
      WHEN EXISTS (SELECT 1 FROM threads WHERE id IN (${d.set(1)}) AND memory_audience <> '') THEN 'Threads delegated to a restricted audience must stay on their home computer.'
      WHEN EXISTS (SELECT 1 FROM turns WHERE thread_id IN (${d.set(1)}) AND status IN ('queued','running')) THEN 'A turn is running or queued. Wait for it to finish or stop it, then move.'
      WHEN EXISTS (SELECT 1 FROM threads WHERE id IN (${d.set(1)}) AND status = 'running') THEN 'A turn is running. Wait for it to finish or stop it, then move.'
      WHEN EXISTS (SELECT 1 FROM interaction_requests WHERE thread_id IN (${d.set(1)}) AND status = 'pending') THEN 'A question or approval is waiting for an answer.'
      WHEN EXISTS (SELECT 1 FROM turn_steers WHERE thread_id IN (${d.set(1)}) AND status IN ('pending','accepted')) THEN 'A message is still being delivered to the running turn.'
      WHEN EXISTS (SELECT 1 FROM thread_items WHERE thread_id IN (${d.set(1)}) AND type = 'background_task' AND status = 'in_progress') THEN 'A background task is still running.'
      WHEN EXISTS (SELECT 1 FROM agent_bus_calls WHERE (source_thread_id IN (${d.set(1)}) OR target_thread_id IN (${d.set(1)}))
        AND (status = 'requested' OR notify_status IN ('pending','steering'))) THEN 'Work with other agents is still in progress.'
      WHEN EXISTS (SELECT 1 FROM computer_agent_calls WHERE owner_user_id = $2 AND direction = 'incoming' AND target_id IN (${d.set(1)})
        AND notify AND NOT detached AND report_status = 'pending' AND target_turn_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM turns u WHERE u.id = target_turn_id AND u.status IN ('queued','running'))) THEN 'Another computer waits for a report from this thread.'
      WHEN EXISTS (SELECT 1 FROM bot_thread_watches w JOIN turns u ON u.id = w.target_turn_id WHERE w.target_thread_id IN (${d.set(1)}) AND NOT w.delivered
        AND u.status IN ('queued','running')) THEN 'A bot is waiting for this thread to finish.'
      ELSE '' END AS reason`,
      [family, owner],
    );

    return busy[0]?.reason || (yield* pendingHandoffMove(sql, owner, family));
  });
}

/** The main thread a move takes, with its side threads; or why it cannot be moved at all. */
export function threadFamily(sql: Sql, owner: string, threadId: string, lock = false) {
  return Effect.gen(function* () {
    const rows = yield* computerQuery<{
      id: string;
      kind: string;
      parent_thread_id: string | null;
      title: string;
      runtime: string;
      moved_to: string | null;
      deleted_at: Date | null;
      archived_at: Date | null;
      project_id: string;
    }>(
      sql,
      (
        d,
      ) => `SELECT id, kind, parent_thread_id, title, runtime, moved_to, deleted_at, archived_at, project_id FROM threads
        WHERE owner_user_id = $2 AND (id = $1 OR (parent_thread_id = $1 AND deleted_at IS NULL)) ORDER BY (id = $1) DESC, created_at, id${lock && !d.sqlite ? " FOR NO KEY UPDATE" : ""}`,
      [threadId, owner],
    );

    const main = rows[0];

    if (!main || main.id !== threadId || main.deleted_at)
      return { error: "Thread not found", main: undefined, family: [] };

    if (main.kind !== "main") return { error: "Move its main thread; side threads move with it.", main, family: [] };

    if (main.moved_to) return { error: "This thread is already moving.", main, family: [] };

    if (rows.some((r) => r.runtime !== "worker"))
      return { error: "Threads without a worker can't move yet.", main, family: [] };

    return { error: "", main, family: rows.map((r) => r.id) };
  });
}

/** Why a bot cannot move now; empty when it can. */
export function botBlocker(sql: Sql, owner: string, botId: string) {
  return Effect.gen(function* () {
    const bot = (yield* sql.unsafe<{ moved_to: string | null }>(
      `SELECT moved_to FROM bots WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NULL`,
      [botId, owner],
    ))[0];

    if (!bot) return "Bot not found";

    if (bot.moved_to) return "This bot is already moving.";

    const busy = yield* computerQuery<{ reason: string }>(
      sql,
      (d) => `SELECT CASE
      ${d.sqlite ? `WHEN EXISTS (SELECT 1 FROM bot_history_resets WHERE bot_id = $1 AND lease_until > ${d.now}) THEN 'The bot is summarizing its conversation. Wait for the summary, then move.'` : ""}
      WHEN EXISTS (SELECT 1 FROM bot_turns WHERE bot_id = $1 AND status IN ('queued','running','waiting')) THEN 'The bot is working. Wait for it to finish or stop it, then move.'
      WHEN EXISTS (SELECT 1 FROM bot_approvals WHERE bot_id = $1 AND status = 'pending') THEN 'A card waits for your answer.'
      WHEN EXISTS (SELECT 1 FROM bot_thread_watches WHERE bot_id = $1 AND NOT delivered) THEN 'The bot is waiting for a thread to finish.'
      ELSE '' END AS reason`,
      [botId],
    );

    return busy[0]?.reason ?? "";
  });
}

// ------------------------------------------------------------------ source: freeze, export, commit, roll back

/** Freezes a thread family for a move and records it, in one transaction. Returns an error text or the frozen state. */
export function freezeThread(
  store: ComputerStore,
  input: { moveId: string; threadId: string; target: string; batchId?: string; placement: JsonValue },
) {
  return transaction(store, (sql) =>
    Effect.gen(function* () {
      const owner = store.owner;
      const first = yield* threadFamily(sql, owner, input.threadId, true);

      if (first.error || !first.main) return { error: first.error };
      // Read again holding the main thread: a side thread whose insert held its parent first is committed now, and no
      // other can join (its admission waits for the main thread and then sees moved_to).
      const { error, main, family } = yield* threadFamily(sql, owner, input.threadId, true);

      if (error || !main) return { error };
      // Let in-flight side-thread writes finish their parent FK checks while we collect the family.
      // Once we hold every row, exclude the move guards' KEY SHARE locks before checking for work.
      yield* computerQuery(sql, (d) => `SELECT id FROM threads WHERE id IN (${d.set(1)}) ORDER BY id ${d.lock}`, [
        family,
      ]);
      const blocked = yield* threadBlocker(sql, owner, family);

      if (blocked) return { error: blocked };

      // A schedule cannot fire while the thread moves: paused here, its next run restored by a rollback
      // and carried to the new home by the export.
      const schedules = yield* computerQuery<{ id: string; status: string; next_run_at: string | null }>(
        sql,
        (
          d,
        ) => `SELECT id, status, ${d.sqlite ? "next_run_at" : "to_json(next_run_at)#>>'{}'"} AS next_run_at FROM schedules
      WHERE thread_id IN (${d.set(1)}) AND status IN ('active','paused') ORDER BY id ${d.lock}`,
        [family],
      );

      yield* computerQuery(
        sql,
        (d) =>
          `UPDATE schedules SET status = 'paused', next_run_at = NULL, lease_owner = NULL, lease_until = NULL, updated_at = ${d.now} WHERE id IN (${d.set(1)})`,
        [schedules.map((s) => s.id)],
      );
      yield* computerQuery(sql, (d) => `UPDATE threads SET moved_to = $2 WHERE id IN (${d.set(1)})`, [
        family,
        input.target,
      ]);
      const frozen: Frozen = { schedules: [...schedules], family };
      yield* sql.unsafe(
        `INSERT INTO computer_moves(owner_user_id,id,role,peer_node_id,kind,item_id,batch_id,title,state,placement,frozen)
      VALUES ($1,$2,'source',$3,'thread',$4,$5,$6,'preparing',$7,$8)`,
        [
          owner,
          input.moveId,
          input.target,
          input.threadId,
          input.batchId ?? null,
          main.title,
          JSON.stringify(input.placement),
          JSON.stringify(frozen),
        ],
      );

      return { error: "", title: main.title, family };
    }),
  );
}

export function freezeBot(
  store: ComputerStore,
  input: { moveId: string; botId: string; target: string; batchId?: string },
) {
  return transaction(store, (sql) =>
    Effect.gen(function* () {
      const owner = store.owner;

      const rows = yield* computerQuery<{ id: string; name: string }>(
        sql,
        (d) =>
          `SELECT id, configuration ->> 'name' AS name FROM bots WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NULL ${d.lock}`,
        [input.botId, owner],
      );

      if (!rows[0]) return { error: "Bot not found" };
      const blocked = yield* botBlocker(sql, owner, input.botId);

      if (blocked) return { error: blocked };
      yield* sql.unsafe(`UPDATE bots SET moved_to = $2 WHERE id = $1`, [input.botId, input.target]);
      yield* sql.unsafe(
        `INSERT INTO computer_moves(owner_user_id,id,role,peer_node_id,kind,item_id,batch_id,title,state)
      VALUES ($1,$2,'source',$3,'bot',$4,$5,$6,'preparing')`,
        [owner, input.moveId, input.target, input.botId, input.batchId ?? null, rows[0].name ?? "Bot"],
      );

      return { error: "", title: rows[0].name ?? "Bot" };
    }),
  );
}

/** The cut-over on the source: its copy becomes a redirect to the target, in one transaction with the decision. */
export function commitSource(
  store: ComputerStore,
  move: MoveRow,
  home: { nodeId: string; name: string },
  self: string,
) {
  return transaction(store, (sql) =>
    Effect.gen(function* () {
      const owner = store.owner;

      const locked = (yield* computerQuery<MoveRow>(
        sql,
        (d) => `SELECT ${MOVE_COLUMNS} FROM computer_moves WHERE owner_user_id = $1 AND id = $2 ${d.lock}`,
        [owner, move.id],
        moveColumnTypes,
      ))[0];

      if (!locked || locked.state !== "preparing") return locked?.state ?? "missing";
      const ids = move.kind === "thread" ? (move.frozen.family ?? [move.item_id]) : [move.item_id];

      if (move.kind === "thread") {
        yield* computerQuery(
          sql,
          (
            d,
          ) => `UPDATE threads SET deleted_at = coalesce(deleted_at, ${d.now}), deletion_batch_id = $2, title_requested = false, title_revision = title_revision + 1
        WHERE id IN (${d.set(1)})`,
          [ids, move.item_id],
        );
        yield* computerQuery(
          sql,
          (d) =>
            `UPDATE schedules SET status = 'cancelled', next_run_at = NULL, updated_at = ${d.now} WHERE thread_id IN (${d.set(1)}) AND status IN ('active','paused')`,
          [ids],
        );
      } else
        yield* computerQuery(
          sql,
          (d) => `UPDATE bots SET deleted_at = coalesce(deleted_at, ${d.now}), updated_at = ${d.now} WHERE id = $1`,
          [move.item_id],
        );
      // Cross-computer agent relations end with the move, as with an unlink; messages follow the redirect.
      yield* computerQuery(
        sql,
        (d) => `UPDATE computer_agent_calls SET detached = true WHERE owner_user_id = $1 AND
         ((direction='outgoing' AND actor_kind=$3 AND actor_id IN (${d.set(2)}))
         OR (direction='incoming' AND target_kind=$3 AND target_id IN (${d.set(2)})))`,
        [owner, ids, move.kind],
      );

      for (const id of ids)
        yield* redirect(sql, owner, {
          itemId: id,
          kind: move.kind,
          homeNodeId: home.nodeId,
          homeName: home.name,
          fromNodeId: self,
        });
      yield* computerQuery(
        sql,
        (d) =>
          `UPDATE computer_moves SET state = 'committed', updated_at = ${d.now} WHERE owner_user_id = $1 AND id = $2`,
        [owner, move.id],
      );
      yield* audit(sql, owner, `computer.move.${move.kind}.sent`, move.item_id, { move_id: move.id, to: home.nodeId });

      return "committed";
    }),
  );
}

/** A rollback before the cut-over: the thing runs here again. The target is told when it can be reached. */
export function unfreezeSource(
  store: ComputerStore,
  moveId: string,
  error: string,
  state: "aborting" | "aborted" = "aborting",
) {
  return transaction(store, (sql) =>
    Effect.gen(function* () {
      const owner = store.owner;

      const move = (yield* computerQuery<MoveRow>(
        sql,
        (d) =>
          `SELECT ${MOVE_COLUMNS} FROM computer_moves WHERE owner_user_id = $1 AND id = $2 AND role = 'source' ${d.lock}`,
        [owner, moveId],
        moveColumnTypes,
      ))[0];

      if (!move || move.state !== "preparing") return move?.state ?? "missing";

      if (move.kind === "thread") {
        const family = move.frozen.family ?? [move.item_id];
        yield* computerQuery(
          sql,
          (d) => `UPDATE threads SET moved_to = NULL WHERE id IN (${d.set(1)}) AND deleted_at IS NULL`,
          [family],
        );

        for (const s of move.frozen.schedules ?? [])
          yield* computerQuery(
            sql,
            (d) =>
              `UPDATE schedules SET status = $2, next_run_at = $3, updated_at = ${d.now} WHERE id = $1 AND status = 'paused'`,
            [s.id, s.status, s.status === "active" && s.next_run_at ? moveTime(s.next_run_at) : null],
          );
      } else yield* sql.unsafe(`UPDATE bots SET moved_to = NULL WHERE id = $1 AND deleted_at IS NULL`, [move.item_id]);
      yield* computerQuery(
        sql,
        (d) =>
          `UPDATE computer_moves SET state = $3, error = $4, updated_at = ${d.now} WHERE owner_user_id = $1 AND id = $2`,
        [owner, moveId, state, error.slice(0, 500)],
      );

      return state;
    }),
  );
}

/**
 * Unlinking during a cut-over the target never confirmed: the thing stays here. Its copy is restored and
 * the redirect removed; the unlinked computer may keep its own copy, but the two no longer share anything.
 */
export function restoreSource(store: ComputerStore, move: MoveRow) {
  return transaction(store, (sql) =>
    Effect.gen(function* () {
      const owner = store.owner;
      const ids = move.kind === "thread" ? (move.frozen.family ?? [move.item_id]) : [move.item_id];

      if (move.kind === "thread") {
        yield* computerQuery(
          sql,
          (d) =>
            `UPDATE threads SET moved_to = NULL, deleted_at = NULL, deletion_batch_id = NULL WHERE id IN (${d.set(1)})`,
          [ids],
        );

        for (const s of move.frozen.schedules ?? [])
          yield* computerQuery(
            sql,
            (d) =>
              `UPDATE schedules SET status = $2, next_run_at = $3, updated_at = ${d.now} WHERE id = $1 AND status = 'cancelled'`,
            [s.id, s.status, s.status === "active" && s.next_run_at ? moveTime(s.next_run_at) : null],
          );
      } else yield* sql.unsafe(`UPDATE bots SET moved_to = NULL, deleted_at = NULL WHERE id = $1`, [move.item_id]);
      yield* computerQuery(
        sql,
        (d) => `DELETE FROM computer_redirects AS r WHERE r.owner_user_id=$1
        AND EXISTS(SELECT 1 FROM computer_identity i WHERE i.owner_user_id=r.owner_user_id AND i.node_id=r.from_node_id) AND r.kind=$3
        AND r.item_id IN (${d.set(2)}) AND r.home_node_id=$4 AND r.basis='local_move'`,
        [owner, ids, move.kind, move.peer_node_id],
      );
      yield* computerQuery(
        sql,
        (
          d,
        ) => `UPDATE computer_moves SET state = 'aborted', error = 'The other computer was unlinked before it confirmed the move.', updated_at = ${d.now}
      WHERE owner_user_id = $1 AND id = $2`,
        [owner, move.id],
      );
      yield* audit(sql, owner, `computer.move.${move.kind}.restored`, move.item_id, { move_id: move.id });
    }),
  );
}
