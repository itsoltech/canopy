import { create, equals } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { z } from "zod";
import { projectInBotScope, readBotProjectIds } from "../bots/project-scope.ts";
import { InvalidError } from "../errors.ts";
import { Invalid } from "../store/errors.ts";
import { isSqlite } from "../store/storage-sql.ts";
import type { PoolTemplate } from "./driver.ts";
import { validatePoolBranch } from "./project-git.ts";
import { researchAdmitted } from "./research.ts";
import type { Lease, PoolStore } from "./store.ts";

export type TaskActor = {
  kind: "bot" | "agent";
  id: string;
  branch?: string;
  expectedGrant?: string;
  recheck?: () => Promise<void>;
};

export type TaskGrant = {
  kind: TaskActor["kind"];
  id: string;
  grantId: string;
  branch: string;
  maxTaskUsd: number;
};

export const taskChanged = (lease?: Lease) =>
  new InvalidError(
    lease && !lease.automation_kind
      ? "The experiment ended or pool access changed. Validate the setup before starting another run."
      : "Worker pool access changed. Check automation permissions and try again.",
  );

export function automationBots(store: PoolStore) {
  return store.actions.run(
    SqlClient.SqlClient.use((sql) =>
      isSqlite(sql)
        ? sql<{ id: string; name: string }>`SELECT id,coalesce(configuration->>'name','') AS name FROM bots
          WHERE owner_user_id=${store.owner} AND deleted_at IS NULL AND archived_at IS NULL AND moved_to IS NULL
          ORDER BY name COLLATE NOCASE,id`
        : Effect.succeed([]),
    ),
  );
}

export function maximumRun(t: PoolTemplate) {
  return (t.hourlyUsd * t.ttlMinutes) / 60;
}

export function exceeds(amount: number, limit: number) {
  return (
    !Number.isFinite(amount) ||
    !Number.isFinite(limit) ||
    (amount > limit && amount - limit > 8 * Number.EPSILON * Math.max(amount, limit))
  );
}

export async function validateAutomation(store: PoolStore, t: PoolTemplate, a: ui.PoolAutomation) {
  const { botApproval, allBots, botIds, source, branches, maxTaskUsd, allowAgents } = a;
  const unattended = allowAgents || botApproval === "automatic";
  const disabled = !allowAgents && botApproval === "off";

  if (!t.allowAutomation && !disabled) throw new InvalidError("Enable automation on this pool first.");

  if (
    !["ask", "automatic", "off"].includes(botApproval) ||
    (botApproval === "off" ? allBots || botIds.length : allBots === Boolean(botIds.length))
  )
    throw new InvalidError("Choose who can request a worker and how to approve bot requests.");

  if (botIds.length) {
    const owned = new Set((await automationBots(store)).map((bot) => bot.id));

    if (new Set(botIds).size !== botIds.length || botIds.some((id) => !owned.has(id)))
      throw new InvalidError("Choose active bots on this gateway.");
  }

  if (
    !["copy", "ssh"].includes(source) ||
    (source === "ssh" ? !branches.length : branches.length) ||
    branches.length > 64 ||
    new Set(branches).size !== branches.length
  )
    throw new InvalidError(
      "For SSH, choose 1 to 64 distinct branch names. For a workspace copy, clear the branch list.",
    );

  for (const branch of branches) validatePoolBranch(branch);

  if (
    !Number.isFinite(maxTaskUsd) ||
    maxTaskUsd < 0 ||
    ((unattended || maxTaskUsd > 0) && exceeds(maximumRun(t), maxTaskUsd))
  )
    throw new InvalidError("Set the task budget high enough to cover one full run at the pool’s hourly rate.");
}

/** Preserve the token across unrelated policy edits. Never let a client erase an explicit restriction
 * by submitting the previous wire format or replay a grant after a disable/enable cycle. */
export async function withGrant(
  store: PoolStore,
  t: PoolTemplate,
  policy: ui.WorkerPoolPolicy,
  prior: ui.WorkerPoolPolicy | undefined,
  replacing: boolean,
) {
  const a = policy.automation;
  const old = prior?.automation;

  if ((a?.grantId ?? "") !== (old?.grantId ?? "")) throw taskChanged();

  if (!a) return policy;

  if (policy.enabled || !old || !equals(ui.PoolAutomationSchema, old, a)) await validateAutomation(store, t, a);
  const same = old && !replacing && prior.enabled === policy.enabled && equals(ui.PoolAutomationSchema, old, a);
  const grantId = same ? old.grantId : Bun.randomUUIDv7();

  return create(ui.WorkerPoolPolicySchema, { ...policy, automation: { ...a, grantId } });
}

export function permitsActor(a: ui.PoolAutomation | undefined, actor: TaskActor) {
  if (!z.uuid().safeParse(actor.id).success) return false;

  if (!a) return actor.kind === "bot" || actor.kind === "agent";

  if (!a.grantId) return false;

  if (actor.kind === "agent") return a.allowAgents;

  return (
    actor.kind === "bot" && ["ask", "automatic"].includes(a.botApproval) && (a.allBots || a.botIds.includes(actor.id))
  );
}

export async function activeActor(store: PoolStore, actor: TaskActor, project: string) {
  if (actor.kind === "bot") {
    const scope = await store.actions.run(
      SqlClient.SqlClient.use((sql) =>
        readBotProjectIds(sql, store.owner, actor.id).pipe(
          Effect.catchIf(
            (error) => error instanceof Invalid,
            () => Effect.succeed([]),
          ),
        ),
      ),
    );

    return projectInBotScope(scope, project);
  }

  const [thread] = await store.actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql`
    SELECT id FROM threads WHERE id=${actor.id} AND owner_user_id=${store.owner} AND project_id=${project}
      AND archived_at IS NULL AND deleted_at IS NULL AND moved_to IS NULL AND kind='main'
      AND NOT EXISTS (SELECT 1 FROM bot_started_threads b WHERE b.thread_id=threads.id) AND depth=0`,
    ),
  );

  return Boolean(thread);
}

export async function grantActive(store: PoolStore, t: PoolTemplate, policy: ui.WorkerPoolPolicy, row: Lease) {
  if (!row.automation_kind) return researchAdmitted(store, row, policy);
  const a = policy.automation;
  const actor = { kind: row.automation_kind, id: row.automation_id };

  return Boolean(
    t.allowAutomation &&
    policy.enabled &&
    permitsActor(a, actor) &&
    row.automation_grant === (a?.grantId ?? "") &&
    Number(row.max_task_usd) === (a?.maxTaskUsd ?? 0) &&
    row.project_id &&
    (a?.source === "ssh" ? a.branches.includes(row.git_branch) && row.git_head : !row.git_head) &&
    (await activeActor(store, actor, row.project_id)) &&
    (await store.pending.admitted(row)),
  );
}

/** Admission can expire while a task waits for capacity. Only a live tool invocation can
 * fund or populate a new machine. After restart the original call has to reattach first.
 * Ready leases have durable authority and do not depend on the originating turn staying open. */
export class PendingTasks {
  private readonly calls = new Map<string, Set<{ actor: TaskActor; signal: AbortSignal | undefined }>>();

  watch(id: string, actor: TaskActor, signal?: AbortSignal) {
    const observer = { actor, signal };
    const group = this.calls.get(id) ?? new Set<typeof observer>();
    group.add(observer);
    this.calls.set(id, group);

    return () => {
      if (group.delete(observer) && !group.size) this.calls.delete(id);
    };
  }

  async admitted(row: Lease) {
    if (!row.automation_kind || !["queued", "creating", "enrolling", "copying"].includes(row.state)) return true;

    const group = this.calls.get(row.request_id ?? "");

    if (!group) return false;

    for (const { actor, signal } of group) {
      if (actor.id !== row.automation_id || actor.kind !== row.automation_kind || signal?.aborted) continue;

      try {
        await actor.recheck?.();

        if (!signal?.aborted) return true;
      } catch {
        // Revocation and unavailable authority both fail closed. Never persist raw tool failures.
      }
    }

    return false;
  }
}
