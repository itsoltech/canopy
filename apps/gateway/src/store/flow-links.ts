import { SqlClient } from "effect/sql";

export interface FlowSource {
  owner: string;
  project: string;
  digest: string;
}

export function linkFlowThread({ owner, project, digest }: FlowSource, threadId: string) {
  return SqlClient.SqlClient.use(
    (sql) => sql`
    INSERT INTO automation_threads(thread_id,owner_user_id,project_id,source_digest)
    SELECT id,owner_user_id,project_id,${digest} FROM threads
    WHERE id=${threadId} AND project_id=${project} AND owner_user_id=${owner}
      AND deleted_at IS NULL AND moved_to IS NULL RETURNING thread_id`,
  );
}

export function linkedFlowThreads({ owner, project, digest }: FlowSource) {
  return SqlClient.SqlClient.use(
    (sql) => sql<{ id: string }>`
    SELECT t.id FROM automation_threads l
    JOIN threads t ON t.id=l.thread_id AND t.project_id=l.project_id AND t.owner_user_id=l.owner_user_id
    JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id
    WHERE l.owner_user_id=${owner} AND l.project_id=${project} AND l.source_digest=${digest}
      AND t.deleted_at IS NULL AND t.moved_to IS NULL AND p.archived_at IS NULL AND NOT p.config_deleted
    LIMIT 2`,
  );
}
