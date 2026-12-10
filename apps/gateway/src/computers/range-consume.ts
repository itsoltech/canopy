import { runDatabase } from "../database-runner.ts";
import { SqlClient } from "effect/sql";
import { rowLock, databaseNow } from "../store/storage-sql.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { create, toBinary, type Message } from "@bufbuild/protobuf";
import { computerLink as link, ui } from "@canopy/contracts";
import { ThreadSyncGap } from "@canopy/domain/thread-sync";
import { Code, ConnectError } from "@connectrpc/connect";
import { safeOverview } from "./mirror-projection.ts";
import { linkedMessage } from "./remote.ts";
import type { LinkedComputers } from "./runtime.ts";
import { sanitizedRangeReason } from "./range-failure.ts";

export async function consumeThreadRanges(
  host: LinkedComputers,
  node: string,
  subscription: string,
  updates: AsyncIterable<Message>,
  signal: AbortSignal,
  notify: () => void,
) {
  let lastNotified = 0;
  const observation = host.mirror.observe?.(node);

  for await (const message of updates) {
    signal.throwIfAborted();
    const update = linkedMessage(link.MirrorUpdateSchema, message);

    if (update.heartbeat) observation?.heartbeat();

    if (update.rangeFailure) {
      const failure = update.rangeFailure;

      const reason = sanitizedRangeReason(failure.reason);
      await runDatabase(
        host.store.runtime,
        SqlClient.SqlClient.use(
          (sql) =>
            sql`INSERT INTO thread_range_failures(owner_user_id,origin_node_id,thread_id,reason,code,retryable,frame_bytes)
        SELECT ${host.store.owner},${node},${failure.threadId},${reason},${failure.code},${failure.retryable},${failure.frameBytes}
        WHERE EXISTS(SELECT 1 FROM computer_mirror_state
          WHERE owner_user_id=${host.store.owner} AND origin_node_id=${node} AND subscription_id=${subscription} ${rowLock(sql, sql`FOR SHARE`)})
        ON CONFLICT(owner_user_id,origin_node_id,thread_id) DO UPDATE
          SET reason=excluded.reason,code=excluded.code,retryable=excluded.retryable,
            frame_bytes=excluded.frame_bytes,failed_at=${databaseNow(sql)}`,
        ).pipe(queryFamily("mirrors.write"), queryRpc),
      );
      console.warn("Thread range catch-up failed", {
        reason,
        code: failure.code,
        retryable: failure.retryable,
        frameBytes: failure.frameBytes,
      });
      notify();
    }

    if (update.overview)
      await runDatabase(
        host.store.runtime,
        SqlClient.SqlClient.use(
          (sql) => sql`UPDATE computer_mirror_state
        SET overview=${toBinary(ui.GetOverviewResponseSchema, safeOverview(update.overview!))}
        WHERE owner_user_id=${host.store.owner} AND origin_node_id=${node} AND subscription_id=${subscription}`,
        ).pipe(queryFamily("mirrors.write"), queryRpc),
      );

    if (update.removedThreadId) {
      await host.ranges.removeThread(node, subscription, update.removedThreadId);
      notify();
    }

    const batch = update.rangeBatch;

    if (!batch) continue;
    observation?.received(update);

    try {
      await host.ranges.apply(node, subscription, batch);
    } catch (error) {
      if (!(error instanceof ThreadSyncGap)) throw error;

      let cursor = create(ui.ThreadSyncCursorSchema, {
        threadId: batch.threadId,
        epoch: batch.epoch,
        appliedSeq: error.appliedSeq,
      });

      while (cursor.appliedSeq < batch.baseSeq) {
        const repaired = linkedMessage(
          ui.ThreadSyncBatchSchema,
          await one(
            host,
            node,
            link.ThreadMirrorService.method.getThreadRange,
            create(link.ThreadRangeRequestSchema, { cursor, throughSeq: batch.baseSeq }),
            signal,
          ),
        );

        if (repaired.epoch !== batch.epoch || repaired.appliedSeq <= cursor.appliedSeq)
          throw new ConnectError("Thread range changed during repair", Code.DataLoss);
        cursor = await host.ranges.apply(node, subscription, repaired);
      }

      await host.ranges.apply(node, subscription, batch);
    }

    observation?.committed();

    await host.store.query(
      `DELETE FROM thread_range_failures WHERE owner_user_id=$1 AND origin_node_id=$2 AND thread_id=$3
      AND EXISTS(SELECT 1 FROM computer_mirror_state WHERE owner_user_id=$1 AND origin_node_id=$2 AND subscription_id=$4)`,
      [host.store.owner, node, batch.threadId, subscription],
    );

    // This call is deliberately after the database commit. A lost ACK only replays a durable cursor.
    await one(
      host,
      node,
      link.ThreadMirrorService.method.ackThreadRange,
      create(link.ThreadRangeAckSchema, {
        subscriptionId: batch.subscriptionId,
        cursor: { threadId: batch.threadId, epoch: batch.epoch, appliedSeq: batch.appliedSeq },
      }),
      signal,
    );

    if (batch.caughtUp || Date.now() - lastNotified >= 250) {
      notify();
      lastNotified = Date.now();
    }
  }
}

async function one(
  host: LinkedComputers,
  node: string,
  method: Parameters<LinkedComputers["remote"]>[1],
  request: Message,
  signal: AbortSignal,
) {
  for await (const response of host.remote(node, method, request, signal)) return response;
  throw new ConnectError("Missing thread range response", Code.Unavailable);
}
