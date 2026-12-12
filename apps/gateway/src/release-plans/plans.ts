import { create, equals } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { Invalid, NotFound } from "../store/errors.ts";
import { lockedOwnerModule, moduleDisabledMessage } from "../store/module-access.ts";
import { isUuid } from "../store/uuid.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { availableSource, readReadiness } from "./readiness.ts";

export class ReleaseConflict extends Invalid {}

interface PlanRow {
  id: string;
  name: string;
  revision: string;
  confirmed_ms: number | null;
}

function checkAccess(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return yield* Effect.fail(new ReleaseConflict("Update your gateway to use releases."));

    if (!(yield* lockedOwnerModule(sql, owner, "threads")))
      return yield* Effect.fail(new ReleaseConflict(moduleDisabledMessage("threads")));

    return sql;
  });
}

// Read the index and only the selected release's sources, in one snapshot.
export function releasePlans(owner: string, releaseId: string) {
  return Effect.gen(function* () {
    const sql = yield* checkAccess(owner);

    const rows = yield* sql<PlanRow>`SELECT id, name, revision, confirmed_ms FROM release_plans
      WHERE owner_user_id=${owner} ORDER BY updated_ms DESC, id DESC`;

    const current = releaseId ? rows.find((row) => row.id === releaseId.toLowerCase()) : rows[0];

    if (releaseId && !current) return yield* Effect.fail(new NotFound("Release unavailable. Choose another release."));

    const entries = rows.map(({ id, name }) => ({ id, name }));

    if (!current) return create(ui.ReleasePlansSchema);

    const { conditions, readyCount } = yield* readReadiness(owner, current.id);
    const ready = conditions.length > 0 && readyCount === conditions.length;

    return create(ui.ReleasePlansSchema, {
      entries,
      selected: {
        id: current.id,
        name: current.name,
        revision: current.revision,
        conditions,
        readyCount,
        canConfirm: ready && current.confirmed_ms === null,
        confirmed: ready && current.confirmed_ms !== null,
        confirmedMs: BigInt(current.confirmed_ms ?? 0),
      },
    });
  });
}

const valid = (value: string, limit: number) => value.length <= limit && !value.includes("\0");

function saveCondition(owner: string, plan: ui.ReleasePlan, input: ui.SaveReleaseCondition) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const project = input.projectId.toLowerCase();
    const thread = input.threadId.toLowerCase();
    const requirement = input.requirement.trim();
    const blocker = input.blocker.trim();

    if (!requirement || !valid(requirement, 500) || !valid(blocker, 500))
      return yield* Effect.fail(new Invalid("Enter a condition. Use up to 500 characters per field."));

    if (!isUuid(project) || !isUuid(thread) || !(yield* availableSource(owner, project, thread)))
      return yield* Effect.fail(new NotFound("Thread unavailable. Choose another thread."));

    if (!input.conditionId) {
      if (plan.conditions.length >= 100)
        return yield* Effect.fail(new Invalid("This release has 100 conditions. Remove one to add another."));

      yield* sql`INSERT INTO release_conditions
        (id, owner_user_id, release_id, project_id, thread_id, requirement, blocker)
        VALUES (${Bun.randomUUIDv7()}, ${owner}, ${plan.id}, ${project}, ${thread}, ${requirement}, ${blocker})`;

      return;
    }

    const before = plan.conditions.find((row) => row.id === input.conditionId);

    if (!before) return yield* Effect.fail(missingCondition());

    // A changed claim or source needs a new, explicit choice of evidence.
    const retain = before.projectId === project && before.threadId === thread && before.requirement === requirement;

    yield* sql`UPDATE release_conditions SET requirement=${requirement}, blocker=${blocker},
        project_id=${project}, thread_id=${thread}
        ${retain ? sql`` : sql`, turn_id=NULL, item_id=NULL, evidence_seq=NULL, source_deleted=0, evidence_deleted=0`}
      WHERE owner_user_id=${owner} AND release_id=${plan.id} AND id=${before.id}`;
  });
}

const missingCondition = () => new NotFound("Condition unavailable. Refresh the release.");

function setEvidence(owner: string, plan: ui.ReleasePlan, input: ui.SetReleaseEvidence) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const condition = plan.conditions.find((row) => row.id === input.conditionId);

    if (!condition) return yield* Effect.fail(missingCondition());
    const ref = input.result;

    if (ref && (!condition.candidate?.ref || !equals(ui.ReleaseResultRefSchema, condition.candidate.ref, ref)))
      return yield* Effect.fail(new ReleaseConflict("This result is no longer current. Review the latest answer."));

    yield* sql`UPDATE release_conditions SET turn_id=${ref?.turnId ?? null}, item_id=${ref?.itemId ?? null},
      evidence_seq=${ref?.lastSeq.toString() ?? null}, evidence_deleted=0
      WHERE owner_user_id=${owner} AND release_id=${plan.id} AND id=${condition.id}`;
  });
}

// Called inside the same BEGIN IMMEDIATE as the checks and the response. A concurrent edit cannot
// silently approve a different set of conditions or pin a replacement answer.
export function changeReleasePlan(owner: string, request: ui.ChangeReleasePlanRequest) {
  return Effect.gen(function* () {
    const { change, releaseId, revision } = request;
    const sql = yield* SqlClient.SqlClient;

    if (change.case === "create" || change.case === "rename") {
      const name = change.value.trim();

      if (!name || !valid(name, 120))
        return yield* Effect.fail(new Invalid("Enter a release name of up to 120 characters."));

      if (change.case === "create") {
        if (releaseId || revision)
          return yield* Effect.fail(new Invalid("Start a new release without an existing ID."));

        yield* checkAccess(owner);
        const id = Bun.randomUUIDv7();

        yield* sql`INSERT INTO release_plans (id, owner_user_id, name, revision, updated_ms)
          VALUES (${id},${owner},${name},${Bun.randomUUIDv7()},${Date.now()})`;

        return yield* releasePlans(owner, id);
      }
    }

    if (!releaseId || !revision || !change.case)
      return yield* Effect.fail(new Invalid("Choose a release and an action."));

    const { selected: plan } = yield* releasePlans(owner, releaseId);

    if (!plan || plan.revision !== revision)
      return yield* Effect.fail(new ReleaseConflict("This release changed. Refresh it and review the changes."));

    if (change.case === "delete") {
      yield* sql`DELETE FROM release_plans WHERE id=${plan.id} AND owner_user_id=${owner}`;

      return yield* releasePlans(owner, "");
    }

    if (plan.confirmed && change.case !== "reopen")
      return yield* Effect.fail(new ReleaseConflict("You confirmed this release. Reopen it to make changes."));

    const now = Date.now();

    switch (change.case) {
      case "saveCondition":
        yield* saveCondition(owner, plan, change.value);
        break;
      case "removeCondition":
        if (!plan.conditions.some((row) => row.id === change.value)) return yield* Effect.fail(missingCondition());

        yield* sql`DELETE FROM release_conditions WHERE owner_user_id=${owner}
          AND release_id=${plan.id} AND id=${change.value}`;
        break;
      case "setEvidence":
        yield* setEvidence(owner, plan, change.value);
        break;
      case "confirm":
        if (!plan.canConfirm)
          return yield* Effect.fail(
            new ReleaseConflict("This release is incomplete. Check each condition and its evidence."),
          );

        break;
      case "rename":
      case "reopen":
        break;
    }

    const name = change.case === "rename" ? change.value.trim() : plan.name;
    yield* sql`UPDATE release_plans SET name=${name}, revision=${Bun.randomUUIDv7()},
      updated_ms=${now}, confirmed_ms=${change.case === "confirm" ? now : null}
      WHERE id=${plan.id} AND owner_user_id=${owner}`;

    return yield* releasePlans(owner, plan.id);
  });
}
