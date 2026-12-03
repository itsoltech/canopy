import type { SqlClient, Statement } from "effect/sql";

/** Provider sessions can outlive a transfer, switch, or rewind; grants must use the worker at that time. */
export function sqliteStorageBindings(sql: SqlClient.SqlClient, worker: string, scope: Statement.Fragment) {
  return sql`
    WITH transfers AS MATERIALIZED (
      SELECT f.value AS thread_id,x.source_worker_id,x.target_worker_id,x.created_at,x.sessions
      FROM thread_transfers_committed_family f JOIN thread_transfers x ON x.id=f.id
    ), relevant AS MATERIALIZED (
      SELECT t.id,t.owner_user_id,t.worker_id,t.provider,t.provider_profile_id,t.provider_thread_id,t.moved_to,t.purge_completed_at
      FROM threads t WHERE ${scope} AND (t.worker_id=${worker} OR t.id IN (
        SELECT thread_id FROM transfers WHERE ${worker} IN (source_worker_id,target_worker_id)))
    ), history(id,provider,profile,session,at) AS (
      SELECT t.id,u.provider,u.provider_profile_id,u.provider_session_id,coalesce(u.started_at,u.queued_at)
        FROM relevant t JOIN turns u ON u.thread_id=t.id WHERE u.provider IS NOT NULL
      UNION ALL SELECT t.id,s.source_provider,coalesce(nullif(s.source_profile_id,''),'native'),s.source_session_id,s.created_at
        FROM relevant t JOIN thread_provider_switches s ON s.thread_id=t.id AND s.state='completed'
      UNION ALL SELECT t.id,s.target_provider,coalesce(nullif(s.target_profile_id,''),'native'),s.target_session_id,s.created_at
        FROM relevant t JOIN thread_provider_switches s ON s.thread_id=t.id AND s.state='completed'
      UNION ALL SELECT t.id,coalesce(r.source_binding->>'provider',u.provider),coalesce(r.source_binding->>'profileId',u.provider_profile_id),
        r.source_provider_thread_id,r.created_at FROM relevant t JOIN thread_rewinds r ON r.thread_id=t.id JOIN turns u ON u.id=r.turn_id
      UNION ALL SELECT t.id,coalesce(r.replacement_binding->>'provider',u.provider),coalesce(r.replacement_binding->>'profileId',u.provider_profile_id),
        r.replacement_provider_thread_id,r.created_at FROM relevant t JOIN thread_rewinds r ON r.thread_id=t.id JOIN turns u ON u.id=r.turn_id
    ), moved AS (
      SELECT x.thread_id,s.value AS binding,x.source_worker_id,x.target_worker_id
      FROM transfers x JOIN relevant t ON t.id=x.thread_id JOIN json_each(x.sessions) s ON s.value->>'threadId'=t.id
    ), bindings(id,worker,provider,profile,session) AS (
      SELECT id,worker_id,provider,coalesce(nullif(provider_profile_id,''),'native'),provider_thread_id FROM relevant
      UNION ALL SELECT h.id,coalesce((SELECT x.source_worker_id FROM transfers x WHERE x.thread_id=h.id
        AND x.created_at>h.at ORDER BY x.created_at LIMIT 1),t.worker_id),h.provider,h.profile,h.session
        FROM history h JOIN relevant t ON t.id=h.id
      UNION ALL SELECT thread_id,source_worker_id,binding->>'provider',coalesce(nullif(binding->>'sourceProfileId',''),'native'),
        binding->>'providerThreadId' FROM moved WHERE binding->>'sourceProfileId' IS NOT NULL
      UNION ALL SELECT thread_id,target_worker_id,binding->>'provider',coalesce(nullif(binding->>'targetProfileId',''),'native'),
        binding->>'providerThreadId' FROM moved WHERE binding->>'targetProfileId' IS NOT NULL
    )
      SELECT t.id,t.owner_user_id,t.moved_to,t.purge_completed_at,b.worker,b.provider,b.profile,b.session
      FROM bindings b JOIN relevant t ON t.id=b.id WHERE b.worker=${worker}`;
}
