import { runDatabase } from "../database-runner.ts";
import { secondsFromNow, databaseNow } from "../store/storage-sql.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { GatewayCore } from "../core/core.ts";
import { coreState } from "../core/core-context.ts";
import { forward, peerOf } from "../api/routed-home.ts";
import { single } from "../api/routed-context.ts";
import { uuid } from "./content.ts";

/** Never retries a send. Native admission receipts cover every result, including goals. */
export async function reconcileDraftDelivery(
  core: GatewayCore,
  request: ui.GetComposerDraftDeliveryRequest,
  signal: AbortSignal,
) {
  const { runtime, userId } = core[coreState].options;

  if (!request.clientRequestId || (request.id && !uuid.test(request.id)))
    throw new ConnectError("Delivery unavailable", Code.InvalidArgument);

  const receipt = request.id
    ? await runDatabase(
        runtime,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          return (yield* sql<{
            sent: boolean;
            active: boolean;
          }>`SELECT sent,send_active_until>${databaseNow(sql)} AS active
      FROM composer_drafts WHERE id=${request.id.toLowerCase()} AND owner_user_id=${userId}
      AND delivery_request_id=${request.clientRequestId} AND (${request.threadId}='' OR target_thread_ref=${request.threadId})`)[0];
        }),
      )
    : undefined;

  if (receipt?.sent && request.threadId)
    return create(ui.ComposerDraftDeliverySchema, { confirmed: true, threadId: request.threadId });
  const node = splitId(request.threadId || request.workspaceId).node;
  let confirmed = Boolean(receipt?.sent);
  let threadId = "";
  let preparing: boolean | undefined;

  if (node) {
    const method = ui.GatewayService.method.getComposerDraftDelivery;

    const response = await single<ui.ComposerDraftDelivery>(
      forward(
        core,
        await peerOf(core, node),
        method,
        create(ui.GetComposerDraftDeliveryRequestSchema, { ...request, id: "" }),
        signal,
      ),
    );

    confirmed ||= response.confirmed;
    threadId = response.threadId;

    if (threadId && response.inFlight) preparing = true;
  } else if (!request.threadId) {
    const creation = await runDatabase(
      runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return (yield* sql<{ id: string; admitted: boolean; preparing: boolean | null }>`SELECT t.id,
          CASE WHEN t.preparation_fingerprint IS NOT NULL THEN
            t.status='creating' AND t.archived_at IS NULL END AS preparing,
          EXISTS (SELECT 1 FROM turns r WHERE r.thread_id=t.id
            AND r.client_request_id=${request.clientRequestId}) AS admitted
          FROM threads t WHERE t.owner_user_id=${userId} AND t.deleted_at IS NULL
            AND t.creation_request_id=${request.clientRequestId} LIMIT 1`)[0];
      }),
    );

    confirmed ||= Boolean(creation?.admitted);
    // A linked caller can hold the sent receipt while this home holds a /goal
    // thread with no initial turn. Identity alone never confirms that creation.
    threadId = creation?.id ?? "";
    preparing = creation?.preparing == null ? undefined : Boolean(creation.preparing);
  } else if (uuid.test(request.threadId)) {
    confirmed = await runDatabase(
      runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const thread =
          (yield* sql`SELECT id FROM threads WHERE id=${request.threadId.toLowerCase()} AND owner_user_id=${userId}`)[0];

        if (!thread) throw new ConnectError("Thread not found", Code.NotFound);

        return (
          (yield* sql`SELECT thread_id AS id FROM thread_message_receipts
        WHERE thread_id=${request.threadId.toLowerCase()} AND client_request_id=${request.clientRequestId}
        UNION ALL SELECT id FROM turns WHERE thread_id=${request.threadId.toLowerCase()} AND client_request_id=${request.clientRequestId}
        UNION ALL SELECT id FROM turn_steers WHERE thread_id=${request.threadId.toLowerCase()} AND client_request_id=${request.clientRequestId} LIMIT 1`)
            .length > 0
        );
      }),
    );

    if (confirmed) threadId = request.threadId;
  }

  if (confirmed && receipt && !receipt.sent)
    await runDatabase(
      runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const updated =
              yield* sql`UPDATE composer_drafts SET sent=true,sending_request_id=NULL,send_active_until=NULL,
        payload=${new Uint8Array()},expires_at=${secondsFromNow(sql, 2592000)} WHERE id=${request.id.toLowerCase()}
        AND owner_user_id=${userId} AND delivery_request_id=${request.clientRequestId} AND NOT sent RETURNING id`;

            if (updated.length)
              yield* sql`DELETE FROM composer_draft_attachments WHERE draft_id=${request.id.toLowerCase()}`;
          }),
        );
      }),
    );

  return create(ui.ComposerDraftDeliverySchema, {
    confirmed,
    inFlight: !confirmed && (preparing ?? Boolean(receipt?.active)),
    threadId,
  });
}
