import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { finishFindings, finishPolicy, setFinishPolicy } from "../finish-check/settings.ts";
import type { FinishScope } from "../finish-check/types.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import type { StoreDatabase } from "../store/transaction.ts";

function finishTarget(scope?: ui.BotFinishScope) {
  const target = scope?.target;

  if (!target?.value) return Effect.fail(new Invalid("Select a finish check scope."));

  const kinds = { projectId: "project", roomId: "room", botId: "bot" } as const;

  return Effect.succeed({ kind: kinds[target.case], id: target.value });
}

function visibleFindings(sql: StoreDatabase, owner: string, kind: FinishScope, id: string) {
  return Effect.map(finishFindings(sql, owner, kind, id), (rows) =>
    rows.map((row) => create(ui.BotFinishFindingSchema, { ...row, createdAtMs: BigInt(row.createdAtMs) })),
  );
}

export const listRoomFinishFindings = (sql: StoreDatabase, owner: string, roomId: string) =>
  visibleFindings(sql, owner, "room", roomId).pipe(
    // Owner history survives archival and module changes that make the finish check scope unavailable.
    Effect.catchIf(
      (cause) => cause instanceof NotFound,
      () => Effect.succeed([]),
    ),
  );

export const getBotFinishPolicy = (owner: string, request: ui.GetBotFinishPolicyRequest) =>
  SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      const { kind, id } = yield* finishTarget(request.scope);
      const policy = yield* finishPolicy(sql, owner, kind, id);

      return create(ui.BotFinishPolicySchema, policy);
    }),
  );

export const updateBotFinishPolicy = (owner: string, request: ui.UpdateBotFinishPolicyRequest) =>
  SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      const { kind, id } = yield* finishTarget(request.scope);
      const policy = yield* setFinishPolicy(sql, owner, kind, id, request.mode);

      return create(ui.BotFinishPolicySchema, policy);
    }),
  );

export const listBotFinishFindings = (owner: string, request: ui.ListBotFinishFindingsRequest) =>
  SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      const { kind, id } = yield* finishTarget(request.scope);
      const findings = yield* visibleFindings(sql, owner, kind, id);

      return create(ui.ListBotFinishFindingsResponseSchema, { findings });
    }),
  );
