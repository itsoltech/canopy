import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { FinishProjectCheck, NoticeLevel, ThreadEventSchema } from "@canopy/contracts";
import { providerOf } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { insertEvent } from "../store/ingest-events.ts";
import { ownerModule } from "../store/module-access.ts";
import { cleanHistoryText } from "../store/provider-history-redaction.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { finishPacket, warrantsText } from "./assessment.ts";
import { enqueueFinishCheck, finishSample } from "./admission.ts";
import type { FinishEvidence, FinishSource } from "./types.ts";

interface ThreadSourceRow {
  thread_id: string;
  project_id: string;
  worker_id: string;
  provider: string;
  profile_id: string;
  binding_id: string | null;
  model: string;
  cwd: string;
  workspace_id: string;
  worktree_id: string | null;
  permission_mode: string;
  restricted_checkout: boolean;
  turn_revision: number;
  request: string;
  answer: string | null;
  owner_steers: string | null;
  shadow: boolean;
  waiting: boolean;
  needs_user: boolean;
  incomplete: boolean;
}

function sourceRow(sql: SqlClient.SqlClient, owner: string, turnId: string, historical: boolean) {
  return sql<ThreadSourceRow>`
    SELECT t.id AS thread_id,t.project_id,t.worker_id,t.provider,coalesce(t.provider_profile_id,'native') AS profile_id,
      t.provider_binding_id AS binding_id,t.cwd,t.workspace_id,t.worktree_id,t.settings->>'permissionMode' AS permission_mode,
      (json_type(t.settings,'$.sandboxProfile')='object' OR t.agent_id IS NOT NULL OR coalesce(t.settings->>'agentRole','')<>'') AS restricted_checkout,
      (f.mode='shadow') AS shadow,u.revision AS turn_revision,coalesce(nullif(u.model,''),u.usage->>'model','') AS model,
      substr(coalesce(u.input->>'message',u.input->>'text',''),1,6001) AS request,
      (SELECT substr(group_concat(correction,char(10)),1,6001) FROM
        (SELECT substr(coalesce(s.input->>'message',s.input->>'text',''),1,6001) AS correction FROM turn_steers s
         WHERE s.turn_id=u.id AND s.status='delivered' ORDER BY s.delivered_seq,s.id LIMIT 5)) AS owner_steers,
      (SELECT substr(i.content->'agentMessage'->>'text',1,6001) FROM thread_items i
        WHERE i.thread_id=t.id AND i.turn_id=u.id AND i.type='agent_message' AND i.status='completed'
          AND i.parent_item_id IS NULL AND coalesce(i.content->'agentMessage'->>'phase','') IN ('','final_answer')
        ORDER BY (i.content->'agentMessage'->>'phase'='final_answer') DESC, i.last_seq DESC LIMIT 1) AS answer,
      (EXISTS(SELECT 1 FROM pr_check_watches w WHERE w.thread_id=t.id AND w.status='active')
        OR EXISTS(SELECT 1 FROM thread_items i WHERE i.thread_id=t.id AND i.type='background_task' AND i.status='in_progress')
        OR EXISTS(SELECT 1 FROM agent_bus_calls c WHERE c.source_thread_id=t.id AND
          (c.status='requested' OR c.notify_status IN ('pending','steering') OR EXISTS(
           SELECT 1 FROM turns child WHERE child.id=c.target_turn_id AND child.status IN ('queued','running'))))) AS waiting,
      EXISTS(SELECT 1 FROM interaction_requests r WHERE r.thread_id=t.id AND r.status='pending') AS needs_user,
      (EXISTS(SELECT 1 FROM thread_items i WHERE i.thread_id=t.id AND i.turn_id=u.id AND i.type='tool_call')
        OR (SELECT count(*) FROM (SELECT 1 FROM turn_steers s WHERE s.turn_id=u.id AND s.status='delivered' LIMIT 5))>4
        OR json_array_length(u.input,'$.attachments')>0 OR json_array_length(u.input,'$.quotes')>0) AS incomplete
    FROM turns u JOIN threads t ON t.id=u.thread_id JOIN projects p ON p.id=t.project_id
    JOIN finish_policies f ON f.owner_user_id=t.owner_user_id AND f.kind='project' AND f.scope_id=t.project_id
    LEFT JOIN worker_configs config ON config.worker_id=t.worker_id
    JOIN workers w ON w.id=t.worker_id AND w.owner_user_id=t.owner_user_id AND w.capabilities->>'finishCheck'=1 AND w.revoked_at IS NULL AND w.archived_at IS NULL
    WHERE u.id=${turnId} AND u.status='completed' AND u.trigger='user' AND u.author_user_id=${owner}
      AND u.input->>'humanAuthored'=1 AND u.rewind_id IS NULL AND u.withdrawn IS NULL AND u.goal_id IS NULL
      AND u.worktree_switch_source_cwd IS NULL AND u.resumes_turn_id IS NULL
      AND t.owner_user_id=${owner} AND p.owner_user_id=${owner} AND p.archived_at IS NULL AND p.kind='project'
      AND f.mode<>'off'
      AND t.runtime='worker' AND t.kind='main' AND t.origin='user' AND t.interaction_route='human'
      AND t.provider IN ('claude','codex','grok') AND t.memory_audience='' AND t.cwd IS NOT NULL
      AND (u.provider IS NULL OR (u.provider=t.provider AND coalesce(u.provider_profile_id,'native')=coalesce(t.provider_profile_id,'native')))
      AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.rewind_pending_id IS NULL AND t.transfer_pending_id IS NULL
      AND (config.version IS NULL OR (config.applied_ok AND config.applied_version=config.version AND config.updated_at<=u.queued_at))
      AND t.moved_to IS NULL AND ${ownerModule(sql, owner, "threads")}
      ${historical ? sql`` : sql`AND NOT EXISTS(SELECT 1 FROM turns later WHERE later.thread_id=t.id AND later.ordinal>u.ordinal)`}
      AND NOT EXISTS(SELECT 1 FROM turn_steers s WHERE s.turn_id=u.id AND s.status<>'failed'
        AND (s.author_user_id IS NOT t.owner_user_id OR s.input->>'humanAuthored' IS NOT 1 OR s.status<>'delivered'
          OR s.delivered_seq IS NULL OR s.delivered_seq>u.last_seq OR json_array_length(s.input,'$.attachments')>0
          OR json_array_length(s.input,'$.quotes')>0 OR coalesce(s.input->>'message',s.input->>'text','')=''))
      AND NOT EXISTS(SELECT 1 FROM thread_provider_switches s WHERE s.thread_id=t.id AND s.state='completed' AND s.through_seq>=u.first_seq)
      AND NOT EXISTS(SELECT 1 FROM thread_events e WHERE e.thread_id=t.id AND e.seq>u.first_seq AND e.kind='notice'
        AND e.origin='gateway' AND e.payload->'notice'->>'code' IN ('branch_switched','origin_pulled'))
      AND NOT EXISTS(SELECT 1 FROM worker_commands c WHERE c.turn_id=u.id AND c.kind='interruptTurn')
      AND NOT EXISTS(SELECT 1 FROM goals g WHERE g.thread_id=t.id AND g.finished_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM project_secret_leases l WHERE l.thread_id=t.id AND l.turn_id=u.id)
      AND NOT EXISTS(SELECT 1 FROM thread_secrets s WHERE s.thread_id=t.id AND (s.turn_id=u.id OR s.status IN ('saved','pending')))`;
}

const headRequest =
  /^(?:(?:please )?(?:verify|check) (?:that )?HEAD (?:is|matches)|sprawdź,? czy HEAD (?:to|wskazuje na)) ([a-f0-9]{40}|[a-f0-9]{64})[.!?]?$/iu;

const projectRequest =
  /^(?:(?:please )?(run git diff --check|validate package\.json) at|wykonaj (git diff --check) na rewizji|sprawdź (package\.json) na rewizji) ([a-f0-9]{40}|[a-f0-9]{64})[.!?]?$/iu;

function requestedStep(text: string) {
  const match = headRequest.exec(text);

  if (match?.[1])
    return {
      kind: FinishProjectCheck.COMPARE_HEAD,
      id: "requested-head",
      oid: match[1].toLowerCase(),
      label: "checkout HEAD comparison",
    };
  const project = projectRequest.exec(text);

  if (!project?.[4]) return;
  const oid = project[4].toLowerCase();

  return project[3] || project[1]?.toLowerCase().includes("package.json")
    ? { kind: FinishProjectCheck.PACKAGE_JSON, id: "requested-package-json", oid, label: "package.json validation" }
    : { kind: FinishProjectCheck.DIFF_CHECK, id: "requested-diff-check", oid, label: "git diff --check" };
}

function recordedCommands(sql: SqlClient.SqlClient, threadId: string, turnId: string) {
  return sql<{ seq: string; exit_code: number; later_edit: boolean }>`
    SELECT CAST(c.last_seq AS TEXT) AS seq,c.content->'commandExecution'->>'exitCode' AS exit_code,
      EXISTS(SELECT 1 FROM thread_items edit WHERE edit.thread_id=c.thread_id AND edit.type='file_change'
        AND edit.last_seq>c.last_seq) AS later_edit
    FROM thread_items c WHERE c.thread_id=${threadId} AND c.turn_id=${turnId} AND c.parent_item_id IS NULL
      AND c.type='command_execution' AND c.status IN ('completed','failed')
      AND json_type(c.content,'$.commandExecution.exitCode')='integer'
    ORDER BY c.last_seq DESC LIMIT 9`;
}

function threadPacket(sql: SqlClient.SqlClient, owner: string, turnId: string, historical = false) {
  return Effect.gen(function* () {
    if (!isSqlite(sql)) return;
    const [row] = yield* sourceRow(sql, owner, turnId, historical);

    if (!row?.answer?.trim() || !row.request.trim() || !row.model) return;
    const commands = yield* recordedCommands(sql, row.thread_id, turnId);
    const step = row.restricted_checkout || row.owner_steers ? undefined : requestedStep(row.request.trim());

    const request = cleanHistoryText(
      row.owner_steers ? row.request + "\n\nFurther owner instructions:\n" + row.owner_steers : row.request,
    );

    const answer = cleanHistoryText(row.answer);

    if (!commands.length && !step && !warrantsText(request, answer) && !(row.shadow && finishSample(turnId) < 1))
      return;

    const evidence: FinishEvidence[] = commands.slice(0, 8).map((c) => ({
      id: `command-${c.seq}`,
      text: `Recorded command at event ${c.seq} exited with code ${c.exit_code}.${c.later_edit ? " Files changed after this result." : ""}`,
      verify: true,
    }));

    if (step)
      evidence.push({
        id: step.id,
        text: `The owner requested ${step.label} at ${step.oid}.`,
        complete: true,
      });

    const blocked = row.needs_user
      ? "needs_user"
      : row.waiting
        ? "waiting"
        : row.incomplete || row.answer.length > 6000 || request.length > 6000 || commands.length > 8
          ? "unknown"
          : undefined;

    const source: FinishSource = {
      workerId: row.worker_id,
      provider: providerOf(row.provider),
      profileId: row.profile_id,
      model: row.model,
      request,
      answer,
      revision: createHash("sha256")
        .update(JSON.stringify([row, evidence]))
        .digest("hex"),
      evidence,
      ...(blocked && { blocked }),
    };

    return { source, row, step };
  });
}

/** Settings may read an earlier result while a new turn owns the live checkout. */
export const threadFinishSource = (
  sql: SqlClient.SqlClient,
  owner: string,
  turnId: string,
  options?: { historical?: boolean },
) => Effect.map(threadPacket(sql, owner, turnId, options?.historical), (packet) => packet?.source);

export function enqueueThreadFinish(sql: SqlClient.SqlClient, owner: string, turnId: string) {
  return Effect.gen(function* () {
    const packet = yield* threadPacket(sql, owner, turnId);

    if (!packet) return;
    const { project_id: projectId, thread_id: actorId } = packet.row;
    yield* enqueueFinishCheck(sql, {
      kind: "thread",
      owner,
      sourceId: turnId,
      scopeId: projectId,
      projectId,
      actorId,
    }).pipe(
      Effect.catchIf(
        (e) => e instanceof Invalid,
        () => Effect.void,
      ),
    );
    yield* sql`UPDATE finish_checks SET digest=${finishPacket(packet.source).digest}
      WHERE owner_user_id=${owner} AND kind='thread' AND source_id=${turnId} AND state='queued' AND digest=''`;
  });
}

/** Admission, publication and live notification are coordinated by the engine transaction. */
export function publishThreadFinish(sql: SqlClient.SqlClient, owner: string, turnId: string, text: string) {
  return Effect.gen(function* () {
    const packet = yield* threadPacket(sql, owner, turnId);

    if (!packet || packet.source.blocked) return;
    const threadId = packet.row.thread_id;

    const [cursor] = yield* sql<{
      seq: string;
    }>`UPDATE threads SET last_seq=last_seq+1 WHERE id=${threadId} AND owner_user_id=${owner}
      RETURNING CAST(last_seq AS TEXT) AS seq`;

    if (!cursor) return;
    const seq = BigInt(cursor.seq);

    const event = create(ThreadEventSchema, {
      eventId: Bun.randomUUIDv7(),
      threadId,
      turnId,
      occurredAt: timestampNow(),
      body: { case: "notice", value: { level: NoticeLevel.INFO, code: "finish_check", message: text } },
    });

    yield* insertEvent(sql, threadId, seq, event, "gateway");

    return { threadId, seq, event };
  });
}

export const verifyThreadFinish = (sql: SqlClient.SqlClient, owner: string, turnId: string, evidenceId: string) =>
  Effect.map(threadFinishSource(sql, owner, turnId), (source) =>
    !source?.blocked ? source?.evidence.find((e) => e.id === evidenceId && e.verify)?.text : undefined,
  );

export const threadFinishCheckout = (owner: string, turnId: string) =>
  SqlClient.SqlClient.use((sql) =>
    Effect.map(threadPacket(sql, owner, turnId), (packet) =>
      packet?.step && !packet.source.blocked
        ? {
            workerId: packet.row.worker_id,
            cwd: packet.row.cwd,
            step: packet.step,
            revision: packet.source.revision,
          }
        : undefined,
    ),
  );
