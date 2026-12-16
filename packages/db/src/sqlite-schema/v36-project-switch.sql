DROP TRIGGER threads_before_update;

-- Binding transitions require their durable operation and the issuing transaction's privilege.
CREATE TRIGGER threads_before_update BEFORE UPDATE OF
  archived_at, deleted_at, moved_to, rewind_pending_id, transfer_pending_id, project_id, owner_user_id, kind,
  parent_thread_id, root_thread_id, depth, runtime, provider, worker_id, workspace_id, fork_source_thread_id,
  fork_after_turn_id, provider_thread_id, provider_profile_id, provider_binding_id, preparation_fingerprint,
  creation_request_id, cwd, worktree_id, settings ON threads
BEGIN
  WITH transfer AS (
    SELECT ((OLD.transfer_pending_id IS NOT NULL
      AND OLD.transfer_pending_id = canopy_current_setting('canopy.thread_transfer')
      AND NEW.transfer_pending_id IS NULL
      AND (NEW.project_id, NEW.owner_user_id, NEW.kind, NEW.parent_thread_id, NEW.root_thread_id, NEW.depth,
           NEW.runtime, NEW.provider, NEW.fork_source_thread_id, NEW.fork_after_turn_id, NEW.provider_thread_id)
          IS NOT DISTINCT FROM
          (OLD.project_id, OLD.owner_user_id, OLD.kind, OLD.parent_thread_id, OLD.root_thread_id, OLD.depth,
           OLD.runtime, OLD.provider, OLD.fork_source_thread_id, OLD.fork_after_turn_id, OLD.provider_thread_id)
      AND EXISTS (
        SELECT 1 FROM thread_transfers x
        WHERE x.id=OLD.transfer_pending_id AND x.owner_user_id=OLD.owner_user_id AND x.state='prepared'
          AND OLD.id IN (SELECT value FROM json_each(x.family)) AND x.source_worker_id=OLD.worker_id
          AND x.target_worker_id=NEW.worker_id AND x.target_workspace_id=NEW.workspace_id
          AND x.target_cwd=NEW.cwd AND x.target_worktree_id IS NOT DISTINCT FROM NEW.worktree_id
          AND ((json_type(x.sessions)='array' AND json_array_length(x.sessions)=0 AND OLD.provider_thread_id IS NULL AND OLD.provider_binding_id IS NULL
            AND NEW.provider_binding_id IS NULL AND NEW.provider_profile_id IS NOT DISTINCT FROM OLD.provider_profile_id)
           OR (json_type(x.sessions)='array' AND EXISTS(SELECT 1 FROM json_each(x.sessions) p WHERE p.value->>'threadId'=OLD.id
            AND p.value->>'provider'=OLD.provider AND p.value->>'providerThreadId'=OLD.provider_thread_id
            AND coalesce(nullif(p.value->>'sourceProfileId',''),'native')=coalesce(nullif(OLD.provider_profile_id,''),'native')
            AND coalesce(nullif(p.value->>'targetProfileId',''),'native')=coalesce(nullif(NEW.provider_profile_id,''),'native')
            AND coalesce(p.value->>'sourceBindingId','')=coalesce(OLD.provider_binding_id,'')
            AND (OLD.provider_binding_id IS NULL OR p.value->'bindOnTarget' IN ('true','"true"'))
            AND NEW.provider_binding_id IS NOT DISTINCT FROM
              (CASE WHEN p.value->'bindOnTarget' IN ('true','"true"') THEN x.id ELSE OLD.provider_binding_id END)))))) IS TRUE) AS transferred
  ), rewind_bindings AS (
    SELECT r.*,
      CASE r.status WHEN 'completed' THEN r.source_binding ELSE r.replacement_binding END AS previous_binding,
      CASE r.status WHEN 'completed' THEN r.replacement_binding ELSE r.source_binding END AS next_binding
    FROM thread_rewinds r WHERE r.id=OLD.rewind_pending_id
  ), bindings AS (
    SELECT transferred, CASE
      WHEN (NEW.provider,NEW.provider_profile_id,NEW.provider_binding_id)
        IS NOT (OLD.provider,OLD.provider_profile_id,OLD.provider_binding_id) AND NOT transferred
      THEN EXISTS (
        SELECT 1 FROM thread_provider_switches s JOIN turns u ON u.id=s.id
        WHERE s.id=canopy_current_setting('canopy.thread_provider_switch')
          AND s.thread_id=OLD.id AND s.state='completed' AND NEW.provider_binding_id=s.id
          AND u.provider_switch->>'sourceBindingId'=coalesce(OLD.provider_binding_id,'') AND u.status='queued' AND u.rewind_id IS NULL
          AND (u.provider_switch->>'provider', u.provider_switch->>'profileId', u.provider_switch->>'sourceProvider',
               u.provider_switch->>'sourceProfileId',u.provider_switch->>'sourceSessionId')
            = (s.target_provider,coalesce(nullif(s.target_profile_id,''),'native'),s.source_provider,
               coalesce(nullif(s.source_profile_id,''),'native'),s.source_session_id)
          AND EXISTS (SELECT 1 FROM worker_commands c WHERE c.id=s.command_id AND c.turn_id=u.id
            AND c.thread_id=OLD.id AND c.worker_id=OLD.worker_id AND c.kind='prepareThreadProvider'
            AND c.status='completed' AND c.result->'ok' IN ('true','"true"')
            AND c.result->>'$.preparedThreadProvider.providerThreadId'=s.target_session_id
            AND coalesce(nullif(c.result->'$.preparedThreadProvider.resumed','null'),'false') IN (
                      CASE WHEN s.native THEN 'true' ELSE 'false' END,CASE WHEN s.native THEN '"true"' ELSE '"false"' END))
          AND (s.source_provider, coalesce(nullif(s.source_profile_id,''),'native'), s.source_session_id)
            IS NOT DISTINCT FROM (OLD.provider,coalesce(nullif(OLD.provider_profile_id,''),'native'),OLD.provider_thread_id)
          AND (s.target_provider, coalesce(nullif(s.target_profile_id,''),'native'), s.target_session_id)
            IS NOT DISTINCT FROM (NEW.provider,coalesce(nullif(NEW.provider_profile_id,''),'native'),NEW.provider_thread_id)
          AND OLD.runtime='worker' AND OLD.transfer_pending_id IS NULL AND OLD.rewind_pending_id IS NULL
          AND OLD.archived_at IS NULL AND OLD.deleted_at IS NULL AND OLD.moved_to IS NULL
          AND (NEW.archived_at, NEW.deleted_at, NEW.moved_to, NEW.rewind_pending_id, NEW.transfer_pending_id,
               NEW.cwd, NEW.worktree_id, NEW.preparation_fingerprint)
            IS NOT DISTINCT FROM (OLD.archived_at, OLD.deleted_at, OLD.moved_to, OLD.rewind_pending_id, OLD.transfer_pending_id,
               OLD.cwd, OLD.worktree_id, OLD.preparation_fingerprint)
          AND canopy_same_optional_json(OLD.settings->'sandboxProfile',NEW.settings->'sandboxProfile')
      ) OR ((OLD.rewind_pending_id IS NOT NULL
        AND OLD.rewind_pending_id=canopy_current_setting('canopy.thread_rewind_binding')
        AND NEW.rewind_pending_id IS NULL AND OLD.transfer_pending_id IS NULL
        AND (NEW.archived_at,NEW.deleted_at,NEW.moved_to,NEW.cwd,NEW.worktree_id)
          IS NOT DISTINCT FROM (OLD.archived_at,OLD.deleted_at,OLD.moved_to,OLD.cwd,OLD.worktree_id)
        AND canopy_same_optional_json(OLD.settings->'sandboxProfile',NEW.settings->'sandboxProfile')
        AND EXISTS (SELECT 1 FROM rewind_bindings r JOIN worker_commands c ON c.id=r.command_id
          WHERE r.id=OLD.rewind_pending_id AND r.thread_id=OLD.id AND r.owner_user_id=OLD.owner_user_id
            AND c.thread_id=OLD.id AND c.worker_id=OLD.worker_id AND c.kind='rewindThread' AND c.status='completed'
            AND c.result->'ok' IN ('true','"true"') AND c.result->>'$.rewind.providerBindingId'=r.command_id
            AND c.result->>'$.rewind.providerThreadId'=NEW.provider_thread_id AND NEW.provider_binding_id=r.command_id
            AND coalesce(OLD.provider_binding_id,'')=r.previous_binding->>'generation'
            AND r.status IN ('completed','restored')
            AND (r.previous_binding->>'provider',r.previous_binding->>'profileId')=(OLD.provider,coalesce(nullif(OLD.provider_profile_id,''),'native'))
            AND (r.next_binding->>'provider',r.next_binding->>'profileId')=(NEW.provider,coalesce(nullif(NEW.provider_profile_id,''),'native'))
            AND (OLD.provider_thread_id,NEW.provider_thread_id) =
              (CASE r.status WHEN 'completed' THEN r.source_provider_thread_id ELSE r.replacement_provider_thread_id END,
               CASE r.status WHEN 'completed' THEN r.replacement_provider_thread_id ELSE r.source_provider_thread_id END))) IS TRUE)
      ELSE false END AS switched
    FROM transfer
  )
  SELECT CASE
    WHEN OLD.rewind_pending_id IS NOT NULL AND (NEW.archived_at,NEW.deleted_at,NEW.moved_to)
      IS DISTINCT FROM (OLD.archived_at,OLD.deleted_at,OLD.moved_to)
      THEN RAISE(ABORT,'Wait for the thread to finish rewinding.')
    WHEN OLD.transfer_pending_id IS NOT NULL AND (NEW.archived_at,NEW.deleted_at,NEW.moved_to,NEW.rewind_pending_id)
      IS DISTINCT FROM (OLD.archived_at,OLD.deleted_at,OLD.moved_to,OLD.rewind_pending_id)
      THEN RAISE(ABORT,'This thread is moving to another worker. Try again in a moment.')
    WHEN (NEW.provider,NEW.provider_profile_id,NEW.provider_binding_id)
      IS NOT (OLD.provider,OLD.provider_profile_id,OLD.provider_binding_id) AND NOT transferred AND NOT switched
      THEN RAISE(ABORT,'thread placement and lineage are immutable outside an approved provider switch')
    WHEN ((OLD.moved_to IS NULL AND NEW.moved_to IS NOT NULL)
      OR (OLD.transfer_pending_id IS NULL AND NEW.transfer_pending_id IS NOT NULL))
      AND EXISTS (WITH RECURSIVE generation(id) AS (
        SELECT OLD.provider_binding_id UNION SELECT nullif(r.source_binding->>'generation','')
          FROM generation g JOIN thread_rewinds r ON r.thread_id=OLD.id AND r.command_id=g.id AND r.status='restored')
        SELECT 1 FROM thread_provider_switches s JOIN turns switching ON switching.id=s.id
          LEFT JOIN turns receipt ON receipt.id=s.context_turn_id WHERE s.thread_id=OLD.id
          AND (s.state='preparing' OR (s.state='completed' AND s.id IN (SELECT id FROM generation)
            AND switching.rewind_id IS NULL AND (NOT s.context_delivered OR receipt.rewind_id IS NOT NULL))))
      THEN RAISE(ABORT,'Finish the provider switch and its history handoff before moving this thread.')
    WHEN OLD.transfer_pending_id IS NOT NULL AND NOT transferred
      AND (NEW.provider_profile_id IS NOT OLD.provider_profile_id
        OR NOT canopy_same_optional_json(OLD.settings->'sandboxProfile',NEW.settings->'sandboxProfile'))
      THEN RAISE(ABORT,'This thread is moving to another worker. Try again in a moment.')
    WHEN NOT transferred AND (NEW.project_id,NEW.workspace_id) IS NOT (OLD.project_id,OLD.workspace_id)
      AND NOT EXISTS (
        SELECT 1 FROM turns u JOIN agent_bus_calls c ON c.source_turn_id=u.id AND c.source_thread_id=u.thread_id
          JOIN projects p ON p.id=NEW.project_id AND p.owner_user_id=OLD.owner_user_id
          JOIN project_workspaces ws ON ws.project_id=p.id AND ws.id=NEW.workspace_id AND ws.worker_id=OLD.worker_id
        WHERE u.id=canopy_current_setting('canopy.switch_worktree_turn') AND u.thread_id=OLD.id
          AND u.status='running' AND u.rewind_id IS NULL AND u.worktree_switch_source_cwd=OLD.cwd
          AND u.trigger='user' AND u.author_user_id=OLD.owner_user_id AND json_type(u.input,'$.humanAuthored')='true'
          AND OLD.kind='main' AND OLD.origin='user' AND OLD.memory_audience='' AND OLD.remote_parent_ref IS NULL
          AND OLD.transfer_pending_id IS NULL AND OLD.fork_source_thread_id IS NULL
          AND OLD.project_id<>NEW.project_id AND OLD.cwd<>NEW.cwd
          AND p.kind='project' AND p.archived_at IS NULL AND ws.archived_at IS NULL
          AND c.tool='switch_worktree' AND c.status='completed'
          AND c.result->>'project_id'=NEW.project_id AND c.result->>'workspace_id'=ws.id
          AND c.result->>'workspace_root'=ws.root_path AND c.result->>'destination_cwd'=NEW.cwd
          AND nullif(c.result->>'worktree_id','') IS NEW.worktree_id
      )
      THEN RAISE(ABORT,'thread placement and lineage are immutable')
    WHEN NOT transferred AND ((NEW.owner_user_id, NEW.kind, NEW.parent_thread_id, NEW.root_thread_id, NEW.depth,
      NEW.runtime, NEW.worker_id, NEW.fork_source_thread_id)
      IS DISTINCT FROM
      (OLD.owner_user_id, OLD.kind, OLD.parent_thread_id, OLD.root_thread_id, OLD.depth,
      OLD.runtime, OLD.worker_id, OLD.fork_source_thread_id)
      OR (NEW.fork_after_turn_id IS NOT OLD.fork_after_turn_id AND NOT (
          EXISTS (SELECT 1 FROM canopy_replication_adjustments a WHERE a.table_name='threads'
            AND a.entity_id=OLD.id AND a.reason='threads_set_fork_point')
          AND OLD.fork_after_turn_id IS NULL AND OLD.fork_source_thread_id IS NOT NULL
          AND NEW.fork_after_turn_id IS NOT NULL AND NEW.fork_after_turn_id IS (
            SELECT id FROM turns WHERE thread_id=OLD.fork_source_thread_id AND status='completed' AND rewind_id IS NULL
            ORDER BY ordinal DESC LIMIT 1)))
        OR (OLD.preparation_fingerprint IS NOT NULL AND NEW.creation_request_id IS DISTINCT FROM OLD.creation_request_id))
      THEN RAISE(ABORT,'thread placement and lineage are immutable')
    WHEN NOT transferred AND (NEW.cwd, NEW.worktree_id, NEW.preparation_fingerprint)
      IS DISTINCT FROM (OLD.cwd, OLD.worktree_id, OLD.preparation_fingerprint)
      AND NOT (
        OLD.preparation_fingerprint IS NOT NULL AND NEW.preparation_fingerprint IS NULL
        AND OLD.status = 'creating' AND OLD.archived_at IS NULL AND OLD.deleted_at IS NULL AND OLD.moved_to IS NULL
        AND OLD.provider_thread_id IS NULL AND OLD.rewind_pending_id IS NULL
        AND NEW.cwd IS NOT NULL AND NEW.worktree_id IS NOT NULL
        AND NEW.archived_at IS NULL AND NEW.deleted_at IS NULL AND NEW.moved_to IS NULL
        AND NEW.provider_thread_id IS NULL AND NEW.rewind_pending_id IS NULL
      )
      AND NOT (
        OLD.preparation_fingerprint IS NULL AND NEW.preparation_fingerprint IS NULL
        AND OLD.runtime='worker' AND OLD.cwd IS NOT NULL AND NEW.cwd IS NOT NULL
        AND OLD.archived_at IS NULL AND OLD.deleted_at IS NULL AND OLD.moved_to IS NULL AND OLD.rewind_pending_id IS NULL
        AND NEW.archived_at IS NULL AND NEW.deleted_at IS NULL AND NEW.moved_to IS NULL AND NEW.rewind_pending_id IS NULL
        AND nullif(OLD.settings->'sandboxProfile','null') IS NULL
        AND ((NEW.worktree_id IS NOT NULL AND NEW.worktree_id IS DISTINCT FROM OLD.worktree_id) OR
             (NEW.worktree_id IS NULL AND NEW.cwd = (SELECT root_path FROM project_workspaces WHERE id=NEW.workspace_id)))
        AND EXISTS (SELECT 1 FROM turns WHERE id=nullif(canopy_current_setting('canopy.switch_worktree_turn'),'')
                      AND thread_id=OLD.id AND status='running' AND rewind_id IS NULL)
      )
      THEN RAISE(ABORT,'thread worktree placement is immutable outside finalization or an active turn switch')
    WHEN NOT switched AND OLD.provider_thread_id IS NOT NULL AND NEW.provider_thread_id IS DISTINCT FROM OLD.provider_thread_id
      AND (NEW.provider_thread_id IS NULL OR EXISTS (
        SELECT 1 FROM turns WHERE thread_id=NEW.id AND started_at IS NOT NULL
          AND rewind_id IS NULL AND provider_session_id=OLD.provider_thread_id))
      AND NOT EXISTS (
        SELECT 1 FROM thread_rewinds r WHERE r.id=OLD.rewind_pending_id AND r.thread_id=OLD.id
          AND r.owner_user_id=OLD.owner_user_id
          AND ((r.status='completed' AND OLD.provider_thread_id=r.source_provider_thread_id
                 AND NEW.provider_thread_id=r.replacement_provider_thread_id)
            OR (r.status='restored' AND OLD.provider_thread_id=r.replacement_provider_thread_id
                 AND NEW.provider_thread_id=r.source_provider_thread_id)))
      AND NOT (
        OLD.provider='codex' AND nullif(NEW.provider_thread_id,'') IS NOT NULL
        AND OLD.rewind_pending_id IS NULL AND OLD.transfer_pending_id IS NULL
        AND EXISTS (
          SELECT 1 FROM project_secret_leases l JOIN turns u ON u.thread_id=l.thread_id AND u.id=l.turn_id
          WHERE l.thread_id=OLD.id AND l.owner_user_id=OLD.owner_user_id AND l.project_id=OLD.project_id
            AND l.worker_id=OLD.worker_id AND u.provider_session_id=OLD.provider_thread_id
            AND coalesce(l.value_released, l.last_delivery_at IS NOT NULL)
            AND u.rewind_id IS NULL AND u.status IN ('completed','interrupted','failed','cancelled'))
        AND NOT EXISTS (
          SELECT 1 FROM turns u WHERE u.thread_id=OLD.id AND u.started_at IS NOT NULL
            AND (u.provider_session_id=NEW.provider_thread_id
              OR (u.rewind_id IS NULL AND u.status='running' AND u.provider_turn_ref IS NOT NULL)))
        AND EXISTS (
          SELECT 1 FROM thread_events e WHERE e.thread_id=OLD.id AND e.seq>OLD.last_seq
            AND e.origin='worker' AND e.kind='thread_ready'
            AND e.payload->>'$.threadReady.replacesProviderThreadId'=OLD.provider_thread_id
            AND e.payload->>'$.threadReady.providerThreadId'=NEW.provider_thread_id)
      )
      THEN RAISE(ABORT,'provider session replacement requires a completed rewind')
  END
  FROM bindings;
END;
