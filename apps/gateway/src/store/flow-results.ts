import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { runOutcome, runStatus } from "@canopy/domain/automation-runs";
import type { SqlClient } from "effect/sql";
import { ownerModule } from "./module-access.ts";
import { databaseNow } from "./storage-sql.ts";

// Only references are persisted. Both thread creation and queued messages bind the
// request ID to one turn via the unique (thread_id, client_request_id) index.
export interface FlowStep {
  label: string;
  threadId?: string;
  requestId?: string;
  error?: string;
}

interface StepResult {
  label: string;
  error: string | null;
  threadId: string | null;
  acted: number;
  requested: number;
  creationFailed: number | null;
  itemId: string | null;
  turnId: string | null;
  ordinal: number | null;
  status: string | null;
  pending: string | null;
  preview: string | null;
}

export type StoredRun = Pick<ui.AutomationRun, "id" | "event" | "startedAt" | "detail" | "status" | "threadIds"> & {
  steps: StepResult[];
};

const previewLength = 200;

export function flowHistory(sql: SqlClient.SqlClient, owner: string) {
  // Legacy runs have a plain text trail. Resolve access, decisions and the final
  // answer in the same read snapshot as the run, including for paused workflows.
  const recorded = sql`json_valid(r.detail) AND substr(r.detail,1,1)='['`;

  const accessible = sql`t.owner_user_id=r.owner_user_id
      AND t.deleted_at IS NULL AND t.purged_at IS NULL AND t.moved_to IS NULL
      AND ${ownerModule(sql, owner, "threads")}
      AND EXISTS (SELECT 1 FROM projects p WHERE p.id=t.project_id AND p.owner_user_id=t.owner_user_id
        AND p.archived_at IS NULL AND NOT p.config_deleted)`;

  const steps = sql`SELECT json_group_array(json_object(
      'label',s.value->>'label','error',s.value->>'error','threadId',t.id,
      'acted',s.value->>'threadId' IS NOT NULL,'itemId',answer.item_id,
      'requested',s.value->>'requestId' IS NOT NULL,'turnId',u.id,'status',u.status,
      'creationFailed',u.status='failed' AND u.started_at IS NULL
        AND u.client_request_id=t.creation_request_id AND t.provider_thread_id IS NULL,
      'ordinal',CASE WHEN u.withdrawn IS NULL THEN u.ordinal - (SELECT count(*) FROM turns w
        WHERE w.thread_id=t.id AND w.withdrawn IS NOT NULL AND w.ordinal<u.ordinal) END,
      'pending',CASE WHEN u.status IN ('queued','running') THEN (
        SELECT i.kind FROM interaction_requests i WHERE i.thread_id=t.id AND i.turn_id=u.id
          AND i.status='pending' AND i.routed_to='human'
          AND (i.expires_at IS NULL OR i.expires_at>${databaseNow(sql)})
          ORDER BY i.kind='permission' DESC LIMIT 1) END,
      'preview',substr(answer.content->'agentMessage'->>'text',1,${previewLength + 1})
    ) ORDER BY s.key)
    FROM json_each(r.detail) s
    LEFT JOIN threads t ON t.id=s.value->>'threadId' AND ${accessible}
    LEFT JOIN turns u ON u.thread_id=t.id AND u.client_request_id=s.value->>'requestId'
      AND u.author_user_id=t.owner_user_id AND u.rewind_id IS NULL
    LEFT JOIN thread_items answer ON answer.thread_id=u.thread_id AND answer.item_id=(
      SELECT i.item_id FROM thread_items i
      WHERE u.status='completed' AND i.thread_id=u.thread_id AND i.turn_id=u.id AND i.type='agent_message'
        AND i.status='completed' AND i.parent_item_id IS NULL
        AND coalesce(i.content->'agentMessage'->>'phase','') IN ('','final_answer')
      ORDER BY i.first_seq DESC LIMIT 1)`;

  return sql`(SELECT json_group_array(json_object(
      'id',r.id,'startedAt',r.started_at,'event',r.event,'status',r.status,
      'detail',CASE WHEN ${recorded} THEN '' ELSE r.detail END,
      'steps',json(CASE WHEN ${recorded} THEN (${steps}) ELSE '[]' END),
      'threadIds',json(CASE WHEN ${recorded} THEN '[]' ELSE (
        SELECT json_group_array(t.id ORDER BY ids.key) FROM json_each(r.thread_ids) ids
        JOIN threads t ON t.id=ids.value AND ${accessible}) END)) ORDER BY r.sequence DESC)
    FROM automation_runs r WHERE r.owner_user_id=f.owner_user_id AND r.flow_id=f.id)`;
}

function stepStatus(step: StepResult) {
  if (step.error) return "Failed";

  if (!step.requested) return step.acted ? "Completed" : "";

  if (step.pending) return step.pending === "permission" ? "Needs approval" : "Needs input";

  if (!step.status) return "Result unavailable";

  return step.status.charAt(0).toUpperCase() + step.status.slice(1);
}

function preview(text: string | null) {
  if (!text) return "";
  const chars = Array.from(text);

  return chars.length > previewLength ? chars.slice(0, previewLength).join("").trimEnd() + "…" : text;
}

function presentStep(step: StepResult) {
  return create(ui.AutomationRunStepSchema, {
    label: step.label,
    threadId: step.threadId ?? "",
    turnId: step.turnId ?? "",
    itemId: step.itemId ?? "",
    turnOrdinal: step.creationFailed ? 0 : (step.ordinal ?? 0),
    status: stepStatus(step),
    detail: step.creationFailed
      ? "Canopy couldn’t start the thread. Check the workspace and agent settings."
      : (step.error ?? preview(step.preview)),
  });
}

export function presentRun(row: StoredRun) {
  const steps = row.steps.map(presentStep);
  const run = create(ui.AutomationRunSchema, { ...row, steps });

  if (!steps.length) {
    run.status = runStatus(run);

    return run;
  }

  run.threadIds = [...new Set(steps.flatMap((s) => (s.threadId ? [s.threadId] : [])))];
  run.detail = steps.flatMap((s) => (s.status === "Failed" && s.detail ? [s.label, s.detail] : [s.label])).join(" · ");

  if (row.status !== "Skipped") run.status = runOutcome(steps.map((s) => s.status));

  return run;
}
