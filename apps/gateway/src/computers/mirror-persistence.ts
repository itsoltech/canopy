import { runDatabase } from "../database-runner.ts";
import { databaseNow, rowLock, secondsFromNow } from "../store/storage-sql.ts";
import { create, toBinary } from "@bufbuild/protobuf";

import { computerLink as link, ui } from "@canopy/contracts";

import { Effect } from "effect";

import { SqlClient } from "effect/sql";

import type { ComputerStore } from "./store.ts";
import { applyThreadDelta } from "@canopy/domain/thread-mirror";
import { mismatch } from "./mirror.ts";
import { readMirrorSnapshot } from "./mirror-snapshot.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { qualifyId, nodeRef } from "@canopy/domain/computers";
import { notifyDraftOwner } from "../drafts/events.ts";

export type State = { cursor: string; generation: string; overview: Uint8Array | null; subscription_id: string };

/** Authorize the origin and replace its subscription in the same writer statement. */
export function fenceMirrorSubscription(owner: string, node: string) {
  return SqlClient.SqlClient.use(
    (sql) => sql<State>`INSERT INTO computer_mirror_state(owner_user_id,origin_node_id,subscription_id)
      SELECT ${owner},${node},${crypto.randomUUID()} WHERE EXISTS(SELECT 1 FROM computer_peers
        WHERE owner_user_id=${owner} AND node_id=${node} AND (via_node_id IS NULL OR relay_role IN ('home','both')) ${rowLock(sql, sql`FOR SHARE`)})
      ON CONFLICT(owner_user_id,origin_node_id) DO UPDATE SET subscription_id=excluded.subscription_id
      RETURNING cursor,generation,overview,subscription_id`,
  ).pipe(queryFamily("mirrors.write"), queryRpc);
}

/** A staging generation is durably registered before any projection can be written. */
export const registerMirrorGeneration = (owner: string, node: string, generation: string, state: State) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const fenced = yield* sql`SELECT 1 FROM computer_mirror_state WHERE owner_user_id=${owner}
        AND origin_node_id=${node} AND subscription_id=${state.subscription_id}
        AND generation=${state.generation} AND cursor=${state.cursor} ${rowLock(sql)}`;

        if (!fenced.length) return false;
        yield* sql`INSERT INTO computer_mirror_generations(owner_user_id,origin_node_id,generation,subscription_id,lease_until)
        VALUES(${owner},${node},${generation},${state.subscription_id},${secondsFromNow(sql, 300)})`;

        return true;
      }),
    );
  }).pipe(queryFamily("mirrors.write"));

export async function commitMirrorUpdate(
  runtime: ComputerStore["runtime"],
  owner: string,
  node: string,
  generation: string,
  state: State,
  update: link.MirrorUpdate,
  nextOverview: Uint8Array | null,
): Promise<boolean> {
  let draftsChanged = false;

  const committed = await runDatabase(
    runtime,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql.withTransaction(
        Effect.gen(function* () {
          // Lock against unlink (FK cascade) and other instances consuming the same peer.
          const rows = yield* sql<{
            cursor: string;
            generation: string;
            subscription_id: string;
          }>`SELECT cursor,generation,subscription_id FROM computer_mirror_state
              WHERE owner_user_id=${owner} AND origin_node_id=${node} ${rowLock(sql)}`;

          if (!rows[0]) return false;

          if (
            rows[0].cursor !== state.cursor ||
            rows[0].generation !== state.generation ||
            rows[0].subscription_id !== state.subscription_id
          )
            return false;

          if (generation !== state.generation) {
            const staging = yield* sql`UPDATE computer_mirror_generations SET lease_until=${secondsFromNow(sql, 300)}
              WHERE owner_user_id=${owner} AND origin_node_id=${node} AND generation=${generation}
                AND subscription_id=${state.subscription_id} AND lease_until>${databaseNow(sql)} RETURNING generation`;

            if (!staging.length) return false;
          } else {
            yield* sql`INSERT INTO computer_mirror_generations(owner_user_id,origin_node_id,generation,subscription_id)
              VALUES(${owner},${node},${generation},${state.subscription_id}) ON CONFLICT DO NOTHING`;
          }

          if (update.delta) {
            const delta = update.delta;

            if (delta.baseCursor !== state.cursor || !delta.snapshot?.thread) return yield* Effect.fail(mismatch());

            const saved = yield* readMirrorSnapshot(owner, node, delta.snapshot.thread.id, generation);

            if (!saved) return yield* Effect.fail(mismatch());
            update.snapshot = applyThreadDelta(saved.snapshot, delta);
          }

          if (update.snapshot?.thread) {
            const metadata = create(ui.ThreadSchema, update.snapshot.thread);

            yield* sql`INSERT INTO computer_mirror_threads(owner_user_id,origin_node_id,generation,thread_id,snapshot,thread_metadata)
                VALUES(${owner},${node},${generation},${update.snapshot.thread.id},${toBinary(ui.ThreadSnapshotSchema, update.snapshot)},${toBinary(ui.ThreadSchema, metadata)})
                ON CONFLICT(owner_user_id,origin_node_id,generation,thread_id) DO UPDATE SET snapshot=excluded.snapshot,thread_metadata=excluded.thread_metadata`;
          }

          if (update.removedThreadId) {
            const removed = yield* sql`DELETE FROM composer_drafts WHERE owner_user_id=${owner}
              AND target_thread_ref=${qualifyId(update.removedThreadId, node)} RETURNING id`;

            draftsChanged ||= removed.length > 0;
            yield* sql`DELETE FROM computer_thread_panels WHERE owner_user_id=${owner} AND origin_node_id=${node}
              AND thread_id=${update.removedThreadId}`;
            yield* sql`DELETE FROM computer_mirror_threads WHERE owner_user_id=${owner} AND origin_node_id=${node}
              AND generation=${generation} AND thread_id=${update.removedThreadId}`;
          }

          if (update.commit) {
            if (generation !== state.generation) {
              const removed = yield* sql`DELETE FROM composer_drafts AS d WHERE d.owner_user_id=${owner}
                AND substr(d.target_thread_ref,length(d.target_thread_ref)-${nodeRef(node).length})=${"~" + nodeRef(node)} AND NOT EXISTS (
                  SELECT 1 FROM computer_mirror_threads t WHERE t.owner_user_id=${owner}
                  AND t.origin_node_id=${node} AND t.generation=${generation}
                  AND CAST(t.thread_id AS TEXT)||'~'||${nodeRef(node)}=d.target_thread_ref) RETURNING id`;

              draftsChanged ||= removed.length > 0;
            }

            yield* sql`UPDATE computer_mirror_state SET cursor=${update.cursor},generation=${generation},overview=coalesce(${nextOverview},overview)
                WHERE owner_user_id=${owner} AND origin_node_id=${node}`;
          }

          return true;
        }),
      );
    }).pipe(queryFamily("mirrors.write"), queryRpc),
  );

  if (committed && draftsChanged) notifyDraftOwner(runtime, owner);

  return committed;
}
