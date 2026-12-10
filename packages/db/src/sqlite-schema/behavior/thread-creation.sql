CREATE TRIGGER threads_require_parent BEFORE INSERT ON threads
WHEN NEW.parent_thread_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'parent thread is archived or deleted') WHERE NOT EXISTS (SELECT 1 FROM threads p WHERE p.id=NEW.parent_thread_id AND p.archived_at IS NULL AND p.deleted_at IS NULL);
  SELECT RAISE(ABORT,'The parent thread is still preparing its worktree.') WHERE EXISTS (SELECT 1 FROM threads p WHERE p.id=NEW.parent_thread_id AND p.preparation_fingerprint IS NOT NULL);
  SELECT RAISE(ABORT,'This thread is moving to another worker. Try again in a moment.') WHERE EXISTS (SELECT 1 FROM threads p WHERE p.id=NEW.parent_thread_id AND (p.transfer_pending_id IS NOT NULL OR p.moved_to IS NOT NULL));
  SELECT RAISE(ABORT,'side thread must share project, owner and tree with its parent') WHERE NOT EXISTS (SELECT 1 FROM threads p WHERE p.id=NEW.parent_thread_id AND (NEW.project_id,NEW.owner_user_id,NEW.root_thread_id,NEW.depth) IS
      (p.project_id,p.owner_user_id,p.root_thread_id,p.depth+1));
  SELECT RAISE(ABORT,'side thread must run in its parent workspace on the same worker') WHERE NOT EXISTS (SELECT 1 FROM threads p WHERE p.id=NEW.parent_thread_id AND (NEW.runtime,NEW.worker_id,NEW.workspace_id) IS (p.runtime,p.worker_id,p.workspace_id));
END;

-- A transfer can relocate a recorded provider session and change its local profile.
CREATE VIEW thread_turn_local_profiles(turn_id, worker_id, profile_id) AS
SELECT u.id, coalesce(moved.target_worker_id,t.worker_id),
  CASE WHEN moved.id IS NULL THEN u.provider_profile_id ELSE (
    SELECT coalesce(nullif(s.value->>'targetProfileId',''),'native') FROM json_each(moved.sessions) s
    WHERE s.value->>'threadId'=u.thread_id AND s.value->>'provider'=u.provider
      AND s.value->>'providerThreadId'=u.provider_session_id AND json_type(s.value,'$.targetProfileId') IS NOT NULL
    LIMIT 1
  ) END
FROM turns u JOIN threads t ON t.id=u.thread_id
LEFT JOIN thread_transfers moved ON moved.id=(
  SELECT x.id FROM thread_transfers_committed_family f JOIN thread_transfers x ON x.id=f.id
  WHERE f.value=u.thread_id AND x.created_at>coalesce(u.started_at,u.queued_at)
  ORDER BY x.created_at DESC LIMIT 1
);

CREATE TRIGGER threads_require_fork BEFORE INSERT ON threads
WHEN NEW.fork_source_thread_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'source thread not found') WHERE NOT EXISTS (SELECT 1 FROM threads s WHERE s.id=NEW.fork_source_thread_id AND s.deleted_at IS NULL);
  SELECT RAISE(ABORT,'Wait for the thread to finish rewinding.') WHERE EXISTS (SELECT 1 FROM threads s WHERE s.id=NEW.fork_source_thread_id AND s.rewind_pending_id IS NOT NULL);
  SELECT RAISE(ABORT,'fork source must be in the same thread tree') WHERE NEW.kind='side' AND NOT EXISTS (SELECT 1 FROM threads s WHERE s.id=NEW.fork_source_thread_id AND s.root_thread_id=NEW.root_thread_id);
  SELECT RAISE(ABORT,'a forked main thread must share project, owner and worker with its source') WHERE NEW.kind='main' AND NOT EXISTS (SELECT 1 FROM threads s WHERE s.id=NEW.fork_source_thread_id AND
      (s.project_id,s.owner_user_id,s.runtime,s.worker_id) IS (NEW.project_id,NEW.owner_user_id,NEW.runtime,NEW.worker_id));
  SELECT RAISE(ABORT,'The source has no completed visible turn.') WHERE NEW.fork_after_turn_id IS NULL AND NOT EXISTS (SELECT 1 FROM turns u
    WHERE u.thread_id=NEW.fork_source_thread_id AND u.status='completed' AND u.rewind_id IS NULL);
  SELECT RAISE(ABORT,'fork point must be an ended turn of the source thread') WHERE NEW.fork_after_turn_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.id=NEW.fork_after_turn_id
    AND u.thread_id=NEW.fork_source_thread_id AND u.status IN ('completed','failed','interrupted'));
  SELECT CASE
    WHEN coalesce(point.provider,src.provider) <> NEW.provider THEN RAISE(ABORT,'fork must keep the provider of its source turn')
    WHEN EXISTS (SELECT 1 FROM thread_provider_switches s WHERE s.thread_id=src.id AND s.state='completed')
      AND (point.provider_session_id IS NULL OR coalesce(nullif(NEW.provider_profile_id,''),'native') IS NOT (
        SELECT profile_id FROM thread_turn_local_profiles WHERE turn_id=point.id AND worker_id=NEW.worker_id
      )) THEN RAISE(ABORT,'fork requires the recorded session and profile of its source turn')
    END
    FROM threads src JOIN turns point ON point.thread_id=src.id AND point.id=coalesce(NEW.fork_after_turn_id,(
      SELECT u.id FROM turns u WHERE u.thread_id=NEW.fork_source_thread_id AND u.status='completed' AND u.rewind_id IS NULL
      ORDER BY u.ordinal DESC LIMIT 1))
    WHERE src.id=NEW.fork_source_thread_id;
END;

CREATE TRIGGER threads_initial_order AFTER INSERT ON threads
BEGIN
  INSERT INTO canopy_replication_adjustments VALUES('threads',NEW.id,'threads_initial_order');
  UPDATE threads SET sidebar_order_key=thread_order_between(NULL,(
    SELECT coalesce(t.sidebar_order_key,thread_creation_order(t.created_at,t.id)) FROM threads t
    WHERE t.id<>NEW.id AND t.owner_user_id=NEW.owner_user_id AND t.deleted_at IS NULL AND t.archived_at IS NULL
    ORDER BY coalesce(t.sidebar_order_key,thread_creation_order(t.created_at,t.id)) COLLATE BINARY LIMIT 1))
  WHERE id=NEW.id;
  DELETE FROM canopy_replication_adjustments WHERE table_name='threads' AND entity_id=NEW.id AND reason='threads_initial_order';
END;

CREATE TRIGGER threads_set_fork_point AFTER INSERT ON threads
WHEN NEW.fork_source_thread_id IS NOT NULL AND NEW.fork_after_turn_id IS NULL
BEGIN
  INSERT INTO canopy_replication_adjustments VALUES('threads',NEW.id,'threads_set_fork_point');
  UPDATE threads SET fork_after_turn_id=(
    SELECT id FROM turns WHERE thread_id=NEW.fork_source_thread_id AND status='completed' AND rewind_id IS NULL
    ORDER BY ordinal DESC LIMIT 1) WHERE id=NEW.id;
  DELETE FROM canopy_replication_adjustments WHERE table_name='threads' AND entity_id=NEW.id AND reason='threads_set_fork_point';
END;

CREATE TRIGGER threads_require_preparation BEFORE INSERT ON threads
WHEN NEW.preparation_fingerprint IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'worktree preparation must begin on an active creating thread') WHERE NEW.status<>'creating' OR NEW.archived_at IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NEW.moved_to IS NOT NULL;
END;

CREATE TRIGGER threads_worktree_placement_insert BEFORE INSERT ON threads
BEGIN
  SELECT RAISE(ABORT,'thread must use its own workspace worktree and path') WHERE NEW.worktree_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM worktrees w WHERE w.id=NEW.worktree_id AND w.removed_at IS NULL AND NEW.runtime='worker'
      AND (NEW.owner_user_id,NEW.project_id,NEW.workspace_id,NEW.worker_id,NEW.cwd)
        IS (w.owner_user_id,w.project_id,w.workspace_id,w.worker_id,w.path));
  SELECT RAISE(ABORT,'side thread must inherit placement or use the workspace checkout') WHERE NEW.worktree_id IS NULL AND NEW.parent_thread_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM threads p WHERE p.id=NEW.parent_thread_id AND p.worktree_id IS NULL AND NEW.cwd IS p.cwd)
    AND NEW.cwd IS NOT (SELECT root_path FROM project_workspaces WHERE id=NEW.workspace_id);
  SELECT RAISE(ABORT,'worktree removed or cleanup in progress') WHERE EXISTS (SELECT 1 FROM worktrees w WHERE w.id=NEW.worktree_id AND (w.removed_at IS NOT NULL OR w.removal_token IS NOT NULL));
  UPDATE worktrees SET last_used_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now') WHERE id=NEW.worktree_id;
END;

CREATE TRIGGER threads_worktree_placement_update BEFORE UPDATE OF worktree_id ON threads
WHEN NEW.worktree_id IS NOT OLD.worktree_id
BEGIN
  SELECT RAISE(ABORT,'thread must use its own workspace worktree and path') WHERE NEW.worktree_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM worktrees w WHERE w.id=NEW.worktree_id AND w.removed_at IS NULL AND NEW.runtime='worker'
      AND (NEW.owner_user_id,NEW.project_id,NEW.workspace_id,NEW.worker_id,NEW.cwd)
        IS (w.owner_user_id,w.project_id,w.workspace_id,w.worker_id,w.path));
  SELECT RAISE(ABORT,'side thread must inherit placement or use the workspace checkout') WHERE NEW.worktree_id IS NULL AND NEW.parent_thread_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM threads p WHERE p.id=NEW.parent_thread_id AND p.worktree_id IS NULL AND NEW.cwd IS p.cwd)
    AND NEW.cwd IS NOT (SELECT root_path FROM project_workspaces WHERE id=NEW.workspace_id);
  SELECT RAISE(ABORT,'worktree removed or cleanup in progress') WHERE EXISTS (SELECT 1 FROM worktrees w WHERE w.id=NEW.worktree_id AND (w.removed_at IS NOT NULL OR w.removal_token IS NOT NULL));
  UPDATE worktrees SET last_used_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now') WHERE id=NEW.worktree_id;
END;

CREATE TRIGGER protect_external_worktree BEFORE UPDATE ON worktrees
WHEN OLD.external AND (NOT NEW.external OR NEW.path IS NOT OLD.path OR NEW.removed_at IS NOT OLD.removed_at
  OR NEW.removal_token IS NOT NULL OR NEW.branch_source='provisional')
BEGIN
  SELECT RAISE(ABORT,'external worktrees are read-only');
END;

CREATE TRIGGER thread_sandbox_profile_derivation_insert BEFORE INSERT ON threads
BEGIN
  SELECT RAISE(ABORT,'This schedule cannot create a thread without its sandbox profile.')
    WHERE EXISTS (SELECT 1 FROM schedules s WHERE s.id=NEW.schedule_id
      AND nullif(s.new_thread->'sandboxProfile','null') IS NOT NULL
      AND NOT canopy_same_optional_json(s.new_thread->'sandboxProfile',NEW.settings->'sandboxProfile'));
  SELECT RAISE(ABORT,'This schedule cannot derive a thread without preserving the parent sandbox profile.')
    WHERE EXISTS (SELECT 1 FROM schedules s JOIN threads p ON p.id=s.new_thread->>'parentThreadId'
      WHERE s.id=NEW.schedule_id AND nullif(p.settings->'sandboxProfile','null') IS NOT NULL
      AND NOT canopy_same_optional_json(p.settings->'sandboxProfile',NEW.settings->'sandboxProfile'));
  SELECT RAISE(ABORT,'This thread cannot be derived without preserving its sandbox profile.')
    WHERE EXISTS (SELECT 1 FROM threads p WHERE p.id IN (NEW.parent_thread_id,NEW.fork_source_thread_id)
      AND nullif(p.settings->'sandboxProfile','null') IS NOT NULL
      AND NOT canopy_same_optional_json(p.settings->'sandboxProfile',NEW.settings->'sandboxProfile'));
  SELECT RAISE(ABORT,'This worktree continuation must preserve its source sandbox profile.')
    WHERE NEW.creation_request_id GLOB 'worktree-continuation:*'
      AND EXISTS (SELECT 1 FROM threads p WHERE p.owner_user_id=NEW.owner_user_id
        AND p.id=substr(NEW.creation_request_id,length('worktree-continuation:')+1,36)
        AND substr(NEW.creation_request_id,length('worktree-continuation:')+37,1) IN ('',':')
        AND nullif(p.settings->'sandboxProfile','null') IS NOT NULL
        AND NOT canopy_same_optional_json(p.settings->'sandboxProfile',NEW.settings->'sandboxProfile'));
END;

CREATE TRIGGER thread_sandbox_profile_derivation_update BEFORE UPDATE OF moved_to,schedule_id ON threads
BEGIN
  SELECT RAISE(ABORT,'This schedule cannot create a thread without its sandbox profile.')
    WHERE EXISTS (SELECT 1 FROM schedules s WHERE s.id=NEW.schedule_id
      AND nullif(s.new_thread->'sandboxProfile','null') IS NOT NULL
      AND NOT canopy_same_optional_json(s.new_thread->'sandboxProfile',NEW.settings->'sandboxProfile'));
  SELECT RAISE(ABORT,'This schedule cannot derive a thread without preserving the parent sandbox profile.')
    WHERE EXISTS (SELECT 1 FROM schedules s JOIN threads p ON p.id=s.new_thread->>'parentThreadId'
      WHERE s.id=NEW.schedule_id AND nullif(p.settings->'sandboxProfile','null') IS NOT NULL
      AND NOT canopy_same_optional_json(p.settings->'sandboxProfile',NEW.settings->'sandboxProfile'));
  SELECT RAISE(ABORT,'This thread cannot move while a sandbox profile is selected.') WHERE NEW.moved_to IS NOT NULL AND NEW.moved_to IS NOT OLD.moved_to AND nullif(OLD.settings->'sandboxProfile','null') IS NOT NULL;
END;

-- Includes checkouts sharing Git refs across workspaces on the same worker.
CREATE VIEW worktree_branch_usage(worktree_id,thread_id) AS
SELECT w.id,t.id FROM worktrees w JOIN threads t ON t.worker_id=w.worker_id
WHERE t.worktree_id=w.id OR (
  t.worktree_id IS NOT NULL AND EXISTS (SELECT 1 FROM worktrees wt WHERE wt.id=t.worktree_id AND (
    (wt.repo_root=w.repo_root AND wt.detached_commit='' AND wt.branch=w.branch)
    OR lower(wt.base_ref) IN (lower(w.branch),'refs/heads/' || lower(w.branch)) OR canopy_remote_branch(wt.base_ref)=lower(w.branch))))
  OR (t.worktree_id IS NULL AND EXISTS (SELECT 1 FROM project_workspaces ws JOIN workers worker ON worker.id=ws.worker_id
    LEFT JOIN checkout_heads ch ON ch.workspace_id=ws.id WHERE ws.id=t.workspace_id AND (
      instr(branch_cleanup_path_key(t.cwd,worker.os),branch_cleanup_path_key(w.path,worker.os))=1 OR (
        ch.branch=w.branch AND ch.detached_commit='' AND (ws.id=w.workspace_id OR
        instr(branch_cleanup_path_key(ws.root_path,worker.os),branch_cleanup_path_key(w.repo_root,worker.os))=1 OR
        EXISTS (SELECT 1 FROM worktrees wt WHERE wt.workspace_id=ws.id AND wt.repo_root=w.repo_root))))));

CREATE TRIGGER require_available_thread_branch_insert AFTER INSERT ON threads
WHEN NEW.worker_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'Worktree cleanup is in progress. Wait for it to finish, then retry.') WHERE NEW.archived_at IS NULL AND NEW.deleted_at IS NULL AND EXISTS (SELECT 1 FROM worktrees w JOIN worktree_branch_usage u ON u.worktree_id=w.id
    WHERE u.thread_id=NEW.id AND w.removal_token IS NOT NULL AND (w.branch_cleanup_authorized OR w.branch_cleanup_source IS NOT NULL));
END;

CREATE TRIGGER require_available_thread_branch_update AFTER UPDATE OF archived_at,deleted_at,cwd,worktree_id ON threads
WHEN NEW.worker_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'Worktree cleanup is in progress. Wait for it to finish, then retry.') WHERE NEW.archived_at IS NULL AND NEW.deleted_at IS NULL AND EXISTS (SELECT 1 FROM worktrees w JOIN worktree_branch_usage u ON u.worktree_id=w.id
    WHERE u.thread_id=NEW.id AND w.removal_token IS NOT NULL AND (w.branch_cleanup_authorized OR w.branch_cleanup_source IS NOT NULL));
  SELECT RAISE(ABORT,'Worktree cleanup is in progress. Wait for it to finish, then retry.') WHERE OLD.archived_at IS NOT NULL AND OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM worktrees w WHERE w.worker_id=NEW.worker_id AND w.id=NEW.worktree_id
      AND w.removal_token IS NOT NULL AND (w.branch_cleanup_authorized OR w.branch_cleanup_source IS NOT NULL));
END;
