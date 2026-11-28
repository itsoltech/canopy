-- Codex opens a clean session after a turn with a project credential. Its worker journals
-- the old and new session IDs in thread_ready before starting the next turn. Ingest holds
-- the thread lock and writes that event before applying it and advancing last_seq.
-- Existing leases predate release tracking. Their delivery attempts remain evidence that a
-- credential may have reached the worker. New leases record release before the value goes on the link.
ALTER TABLE project_secret_leases ADD COLUMN value_released boolean;
ALTER TABLE project_secret_leases ALTER COLUMN value_released SET DEFAULT false;

CREATE OR REPLACE FUNCTION threads_before_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE transferred boolean := false;
BEGIN
  IF OLD.rewind_pending_id IS NOT NULL AND (NEW.archived_at,NEW.deleted_at,NEW.moved_to)
      IS DISTINCT FROM (OLD.archived_at,OLD.deleted_at,OLD.moved_to) THEN
    RAISE EXCEPTION 'Wait for the thread to finish rewinding.' USING ERRCODE='check_violation';
  END IF;
  IF OLD.transfer_pending_id IS NOT NULL AND (NEW.archived_at,NEW.deleted_at,NEW.moved_to,NEW.rewind_pending_id)
      IS DISTINCT FROM (OLD.archived_at,OLD.deleted_at,OLD.moved_to,OLD.rewind_pending_id) THEN
    RAISE EXCEPTION 'This thread is moving to another worker. Try again in a moment.' USING ERRCODE='check_violation';
  END IF;
  IF OLD.transfer_pending_id IS NOT NULL
     AND OLD.transfer_pending_id::text = current_setting('canopy.thread_transfer', true)
     AND NEW.transfer_pending_id IS NULL
     AND (NEW.project_id, NEW.owner_user_id, NEW.kind, NEW.parent_thread_id, NEW.root_thread_id, NEW.depth,
          NEW.runtime, NEW.provider, NEW.fork_source_thread_id, NEW.fork_after_turn_id, NEW.provider_thread_id)
         IS NOT DISTINCT FROM
         (OLD.project_id, OLD.owner_user_id, OLD.kind, OLD.parent_thread_id, OLD.root_thread_id, OLD.depth,
          OLD.runtime, OLD.provider, OLD.fork_source_thread_id, OLD.fork_after_turn_id, OLD.provider_thread_id)
     AND EXISTS (
       SELECT 1 FROM thread_transfers x
       WHERE x.id=OLD.transfer_pending_id AND x.owner_user_id=OLD.owner_user_id AND x.state='prepared'
         AND OLD.id = ANY(x.family) AND x.source_worker_id=OLD.worker_id
         AND x.target_worker_id=NEW.worker_id AND x.target_workspace_id=NEW.workspace_id
         AND x.target_cwd=NEW.cwd AND x.target_worktree_id IS NOT DISTINCT FROM NEW.worktree_id) THEN
    transferred := true;
  END IF;
  -- What the move checked stays as it was until it ends: the instance and the sandbox profile.
  IF OLD.transfer_pending_id IS NOT NULL AND NOT transferred
     AND (NEW.provider_profile_id, NEW.settings->'sandboxProfile')
         IS DISTINCT FROM (OLD.provider_profile_id, OLD.settings->'sandboxProfile') THEN
    RAISE EXCEPTION 'This thread is moving to another worker. Try again in a moment.' USING ERRCODE='check_violation';
  END IF;
  IF NOT transferred AND ((NEW.project_id, NEW.owner_user_id, NEW.kind, NEW.parent_thread_id, NEW.root_thread_id, NEW.depth,
      NEW.runtime, NEW.provider, NEW.worker_id, NEW.workspace_id, NEW.fork_source_thread_id, NEW.fork_after_turn_id)
     IS DISTINCT FROM
     (OLD.project_id, OLD.owner_user_id, OLD.kind, OLD.parent_thread_id, OLD.root_thread_id, OLD.depth,
      OLD.runtime, OLD.provider, OLD.worker_id, OLD.workspace_id, OLD.fork_source_thread_id, OLD.fork_after_turn_id)
     OR (OLD.preparation_fingerprint IS NOT NULL AND NEW.creation_request_id IS DISTINCT FROM OLD.creation_request_id)) THEN
    RAISE EXCEPTION 'thread placement and lineage are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT transferred AND (NEW.cwd, NEW.worktree_id, NEW.preparation_fingerprint)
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
       AND nullif(OLD.settings->'sandboxProfile','null'::jsonb) IS NULL
       AND ((NEW.worktree_id IS NOT NULL AND NEW.worktree_id IS DISTINCT FROM OLD.worktree_id) OR
            (NEW.worktree_id IS NULL AND NEW.cwd = (SELECT root_path FROM project_workspaces WHERE id=NEW.workspace_id)))
       AND EXISTS (SELECT 1 FROM turns WHERE id=nullif(current_setting('canopy.switch_worktree_turn',true),'')::uuid
                     AND thread_id=OLD.id AND status='running' AND rewind_id IS NULL)
     ) THEN
    RAISE EXCEPTION 'thread worktree placement is immutable outside finalization or an active turn switch' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.provider_thread_id IS NOT NULL AND NEW.provider_thread_id IS DISTINCT FROM OLD.provider_thread_id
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
           AND e.payload #>> '{threadReady,replacesProviderThreadId}'=OLD.provider_thread_id
           AND e.payload #>> '{threadReady,providerThreadId}'=NEW.provider_thread_id)
     ) THEN
    RAISE EXCEPTION 'provider session replacement requires a completed rewind' USING ERRCODE = 'check_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- A composer shell command starts its platform turn before Codex chooses its native session.
-- Bind that turn when the first native turn reference arrives as well as on an ordinary start.
CREATE OR REPLACE FUNCTION turns_rewind_admission() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pending uuid; preparing boolean; session_id text;
BEGIN
  SELECT rewind_pending_id, preparation_fingerprint IS NOT NULL, provider_thread_id INTO pending, preparing, session_id
    FROM threads WHERE id=NEW.thread_id FOR UPDATE;
  IF preparing THEN
    RAISE EXCEPTION 'This thread is still preparing its worktree.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'thread_worktree_preparing';
  END IF;
  IF pending IS NOT NULL AND (TG_OP='INSERT' OR NEW.status='running') THEN
    RAISE EXCEPTION 'This thread is rewinding. Wait for it to finish.' USING ERRCODE='check_violation';
  END IF;
  IF TG_OP='INSERT' OR (OLD.started_at IS NULL AND NEW.started_at IS NOT NULL)
     OR (OLD.provider_turn_ref IS NULL AND NEW.provider_turn_ref IS NOT NULL AND NEW.status='running') THEN
    NEW.provider_session_id := session_id;
  END IF;
  RETURN NEW;
END $$;
