import { rowLock, secondsFromNow, databaseNow } from "../store/storage-sql.ts";
import { advisoryLock } from "../sql-values.ts";
import { isUnplacedComposerTarget } from "@canopy/domain/composer-drafts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { createHash } from "node:crypto";
import type { GatewayCore } from "../core/core.ts";
import { coreState } from "../core/core-context.ts";
import { conflict, decodeDraft, draftColumns, type DraftRow } from "./store.ts";
import { uuid } from "./content.ts";
import { draftSandboxDigest, type DraftSandboxSelection } from "./sandbox.ts";
import { NotFound } from "../store/errors.ts";

export interface DraftDeliveryReceipt {
  sent: boolean;
  notify: boolean;
  attempt: string;
  active: boolean;
  sandboxProfileDigest?: string;
}

const DIGEST_BYTES = 32;

export function prepareDraftDelivery(
  core: GatewayCore,
  id: string,
  revision: bigint,
  target: string,
  kind: "send" | "create",
  bytes: Uint8Array,
  requestId: string,
  parent = "",
  selection?: DraftSandboxSelection,
): Promise<DraftDeliveryReceipt> {
  const attempt = crypto.randomUUID();

  const {
    actions,
    options: { userId },
  } = core[coreState];

  return actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      // Match save/delete lock order: target, then draft. Receipt retries use the same target.
      if (uuid.test(parent))
        yield* sql`SELECT id FROM threads WHERE id=${parent.toLowerCase()} AND owner_user_id=${userId} ${rowLock(sql, sql`FOR UPDATE`)}`;

      if (uuid.test(target)) {
        if (kind === "send")
          yield* sql`SELECT id FROM threads WHERE id=${target.toLowerCase()} AND owner_user_id=${userId} ${rowLock(sql, sql`FOR UPDATE`)}`;
        else
          yield* sql`SELECT p.id FROM projects p JOIN project_workspaces w ON w.project_id=p.id
            WHERE w.id=${target.toLowerCase()} AND p.owner_user_id=${userId} ${rowLock(sql, sql`FOR UPDATE OF p`)}`;
      }

      if (!uuid.test(id)) return yield* Effect.fail(new NotFound("Draft not found"));
      // Serialize a first save against an unsaved send, including qualified remote targets.
      yield* advisoryLock(sql, id.toLowerCase(), 9236);

      const row = (yield* sql<
        DraftRow & { delivery_active: boolean }
      >`SELECT ${draftColumns(sql)},send_active_until>${databaseNow(sql)} AS delivery_active
        FROM composer_drafts WHERE id=${id.toLowerCase()} ${rowLock(sql, sql`FOR UPDATE`)}`)[0];

      const hash = createHash("sha256").update(bytes).digest();

      if (row && row.owner_user_id !== userId) return yield* Effect.fail(new NotFound("Draft not found"));

      if (!row) {
        if (revision) return yield* Effect.fail(new NotFound("Draft not found"));
        const ref = kind === "send" ? target : parent;
        yield* sql`INSERT INTO composer_drafts(id,owner_user_id,device_id,target_key,thread_id,target_thread_ref,
            payload,revision,mutation_id,sending_request_id,send_kind,send_request,delivery_request_id,send_attempt_id,send_active_until)
            VALUES(${id.toLowerCase()},${userId},'send-receipt',${`${kind}:${target}`},
            ${uuid.test(ref) ? ref.toLowerCase() : null},${ref},${new Uint8Array()},1,${requestId},${requestId},${kind},${hash},
            ${requestId},${attempt},${secondsFromNow(sql, 300)})`;

        return { sent: false, notify: false, attempt, active: false };
      }

      const draft = decodeDraft(row);
      // Legacy receipts contain only the request hash. Bound receipts also retain the
      // policy digest, so a retry uses the admitted policy after the draft payload is cleared.
      const signature = row.send_request && Buffer.from(row.send_request);

      const savedDigest =
        signature?.length === DIGEST_BYTES * 2 ? signature.subarray(DIGEST_BYTES).toString("hex") : undefined;

      const unsavedRetry =
        row.device_id === "send-receipt" &&
        row.target_key === `${kind}:${target}` &&
        row.sending_request_id === requestId;

      const draftTarget = draft.target;

      const matchesTarget =
        kind === "send"
          ? draftTarget?.threadId === target
          : draftTarget?.parentThreadId === parent &&
            (draftTarget.workspaceId === target || (!parent && isUnplacedComposerTarget(draftTarget)));

      if (
        (!row.sent &&
          !unsavedRetry &&
          BigInt(row.revision) !== revision &&
          (row.taken_by || draft.content?.clientRequestId !== requestId)) ||
        (!row.sent && !unsavedRetry && !matchesTarget) ||
        (row.send_kind && row.send_kind !== kind) ||
        (signature && !signature.subarray(0, DIGEST_BYTES).equals(hash))
      )
        return yield* Effect.fail(conflict());

      const profile = draft.content?.sandboxProfile;
      const digest = savedDigest ?? (profile ? yield* draftSandboxDigest(userId, profile, selection) : undefined);
      const policy = digest ? { sandboxProfileDigest: digest } : {};

      if (row.sent) return { sent: true, notify: false, attempt, active: false, ...policy };

      if (row.delivery_active) return { sent: false, notify: false, attempt, active: true, ...policy };
      const receiptSignature = digest ? Buffer.concat([hash, Buffer.from(digest, "hex")]) : hash;
      yield* sql`UPDATE composer_drafts SET sending_request_id=${requestId},
        send_kind=${kind},send_request=${receiptSignature},delivery_request_id=${requestId},
        send_attempt_id=${attempt},send_active_until=${secondsFromNow(sql, 300)} WHERE id=${id.toLowerCase()}`;

      return {
        sent: false,
        notify: row.device_id !== "send-receipt" && !row.sending_request_id,
        attempt,
        active: false,
        ...policy,
      };
    }),
  );
}

export function settleDraftDelivery(
  core: GatewayCore,
  id: string,
  attempt: string,
  outcome: "sent" | "unknown" | "rejected",
) {
  const {
    actions,
    options: { userId },
  } = core[coreState];

  return actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const row = (yield* sql<DraftRow>`SELECT ${draftColumns(sql)} FROM composer_drafts WHERE id=${id.toLowerCase()}
        AND owner_user_id=${userId} AND send_attempt_id=${attempt} AND NOT sent ${rowLock(sql, sql`FOR UPDATE`)}`)[0];

      if (!row) return false;

      if (outcome === "sent") {
        yield* sql`UPDATE composer_drafts SET sent=true,send_result=NULL,sending_request_id=NULL,send_active_until=NULL,
          payload=${new Uint8Array()},expires_at=${secondsFromNow(sql, 2592000)} WHERE id=${id.toLowerCase()}`;
        yield* sql`DELETE FROM composer_draft_attachments WHERE draft_id=${id.toLowerCase()}`;
      } else if (outcome === "unknown") {
        yield* sql`UPDATE composer_drafts SET send_active_until=NULL WHERE id=${id.toLowerCase()}`;
      } else if (row.device_id === "send-receipt") {
        yield* sql`DELETE FROM composer_drafts WHERE id=${id.toLowerCase()}`;
      } else {
        yield* sql`UPDATE composer_drafts SET sending_request_id=NULL,send_kind=NULL,send_request=NULL,
          delivery_request_id=NULL,send_attempt_id=NULL,send_active_until=NULL WHERE id=${id.toLowerCase()}`;
      }

      return outcome === "rejected" && row.device_id !== "send-receipt";
    }),
  );
}
