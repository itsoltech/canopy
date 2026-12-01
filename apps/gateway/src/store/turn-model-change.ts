import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { ItemStatus, ThreadEventSchema, type ProfileModels, type ThreadEvent } from "@canopy/contracts";
import { providerOf } from "@canopy/domain/harnesses";
import { eventItemId } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { applyItem, insertEvent } from "./ingest-events.ts";
import { forkChain } from "../computers/range-seed.ts";
import { turnVisible } from "./thread-history-sql.ts";
import { findModel } from "./models.ts";

interface Selection {
  model: string;
  effort: string;
}

const ITEM_PREFIX = "model-change-";

/** Both live worker journals and import pages are outside this item's authoring boundary. */
export function modelChangeEvent(event: ThreadEvent): boolean {
  const body = event.body;

  return (
    Boolean(eventItemId(body)?.startsWith(ITEM_PREFIX)) ||
    ((body.case === "itemStarted" || body.case === "itemCompleted") && body.value.item?.content.case === "modelChange")
  );
}

/** Under the queue's admission lock, alongside the StartTurn outbox entry. */
export function recordTurnModelChange(threadId: string, turnId: string, selection: Selection, catalog?: ProfileModels) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    // Follow the visible fork prefix. Within each thread use execution order, including restored queue entries.
    const [current] = yield* sql<{
      provider: string;
      profile: string;
      name: string;
      source_provider: string | null;
      source_profile: string | null;
      source_name: string;
      native: boolean;
      through_seq: string;
    }>`SELECT u.provider,u.provider_profile_id AS profile,coalesce(target.label,'') AS name,
        s.source_provider,coalesce(nullif(s.source_profile_id,''),'native') AS source_profile,
        coalesce(source.label,'') AS source_name,s.native,CAST(s.through_seq AS TEXT) AS through_seq
      FROM turns u JOIN threads t ON t.id=u.thread_id
      LEFT JOIN thread_provider_switches s ON s.id=u.id AND s.state='completed'
      LEFT JOIN provider_instances target ON target.harness=u.provider AND target.id=u.provider_profile_id
        AND (target.created_by IS NULL OR target.created_by=t.owner_user_id)
      LEFT JOIN provider_instances source ON source.harness=s.source_provider
        AND source.id=coalesce(nullif(s.source_profile_id,''),'native') AND (source.created_by IS NULL OR source.created_by=t.owner_user_id)
      WHERE u.id=${turnId} AND u.thread_id=${threadId}`;

    if (!current) return;

    const [previous] = yield* sql<Selection & { provider: string; profile: string; name: string }>`
      SELECT u.model,u.effort,u.provider,u.provider_profile_id AS profile,coalesce(i.label,'') AS name
      FROM (${forkChain(sql, threadId)}) c JOIN turns u ON u.id=(
        SELECT prior.id FROM worker_commands cmd JOIN turns prior ON prior.id=cmd.turn_id
        WHERE cmd.thread_id=c.thread_id AND cmd.kind='startTurn' AND prior.id<>${turnId}
          AND prior.withdrawn IS NULL AND (CASE WHEN c.level=0 THEN prior.rewind_id IS NULL
            ELSE prior.last_seq<=c.upto_seq AND ${turnVisible(sql, sql`prior.id`, sql`c.upto_seq`)} END)
        ORDER BY cmd.created_at DESC,cmd.id DESC LIMIT 1
      ) JOIN threads t ON t.id=u.thread_id LEFT JOIN provider_instances i ON i.harness=u.provider
        AND i.id=u.provider_profile_id AND (i.created_by IS NULL OR i.created_by=t.owner_user_id)
      ORDER BY c.level LIMIT 1`;

    if (!previous && !current.source_provider) return;
    const previousProvider = current.source_provider ?? previous?.provider ?? current.provider;
    const previousProfile = (current.source_provider ? current.source_profile : previous?.profile) ?? "";
    const sameProfile = previousProvider === current.provider && previousProfile === current.profile;
    const previousModel = previous?.model ?? "";
    const previousEffort = previous?.effort ?? "";

    if (sameProfile && previousModel === selection.model && previousEffort === selection.effort) return;

    const scopedCatalog =
      catalog?.provider === providerOf(current.provider) && (catalog.profileId || "native") === current.profile
        ? catalog
        : undefined;

    const before = scopedCatalog && sameProfile && previousModel ? findModel(scopedCatalog, previousModel) : undefined;
    const after = scopedCatalog && selection.model ? findModel(scopedCatalog, selection.model) : undefined;

    if (before && after && before.id === after.id && previousEffort === selection.effort) return;
    const itemId = `${ITEM_PREFIX}${turnId}`;

    const event = create(ThreadEventSchema, {
      eventId: Bun.randomUUIDv7(),
      threadId,
      turnId,
      occurredAt: timestampNow(),
      body: {
        case: "itemCompleted",
        value: {
          item: {
            itemId,
            status: ItemStatus.COMPLETED,
            content: {
              case: "modelChange",
              value: {
                previousModel,
                previousEffort,
                previousProvider: providerOf(previousProvider),
                provider: providerOf(current.provider),
                previousProfileId: previousProfile,
                profileId: current.profile,
                previousProfileName: current.source_provider ? current.source_name : (previous?.name ?? ""),
                profileName: current.name,
                contextDetails: current.source_provider
                  ? current.native
                    ? previousProvider === current.provider
                      ? "Resumed the existing session with the selected profile."
                      : `Resumed an earlier session and included subsequent conversation history through event ${current.through_seq}.`
                    : `Started a new session with conversation history through event ${current.through_seq}.`
                  : "",
                ...selection,
                previousModelName: before?.displayName ?? "",
                modelName: after?.displayName ?? "",
              },
            },
          },
        },
      },
    });

    const [row] = yield* sql<{ last_seq: string }>`UPDATE threads SET last_seq=last_seq+1 WHERE id=${threadId}
      AND NOT EXISTS (SELECT 1 FROM thread_items WHERE thread_id=${threadId} AND item_id=${itemId})
      RETURNING CAST(last_seq AS TEXT) AS last_seq`;

    if (!row) return;
    const seq = BigInt(row.last_seq);
    yield* insertEvent(sql, threadId, seq, event, "gateway");
    yield* applyItem(sql, threadId, seq, event);

    return { seq, event };
  });
}
