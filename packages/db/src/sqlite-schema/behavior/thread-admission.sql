CREATE TRIGGER turns_admission_insert BEFORE INSERT ON turns
BEGIN
  SELECT RAISE(ABORT, 'thread is archived or deleted')
    WHERE NEW.thread_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND archived_at IS NULL AND deleted_at IS NULL);
  SELECT RAISE(ABORT, 'This thread is still preparing its worktree.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND preparation_fingerprint IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is rewinding. Wait for it to finish.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND rewind_pending_id IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is moving to another worker. Try again in a moment.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND transfer_pending_id IS NOT NULL);
  SELECT RAISE(ABORT, 'canopy: this thread is moving to another computer')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND moved_to IS NOT NULL);
  SELECT RAISE(ABORT, 'worktree removed or cleanup in progress')
    WHERE NEW.status IN ('queued','running') AND EXISTS (SELECT 1 FROM worktrees w JOIN threads t ON t.worktree_id=w.id
      WHERE t.id=NEW.thread_id AND (w.removed_at IS NOT NULL OR w.removal_token IS NOT NULL));
  UPDATE worktrees SET last_used_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
    WHERE id=(SELECT worktree_id FROM threads WHERE id=NEW.thread_id) AND NEW.status IN ('queued','running');
END;

CREATE TRIGGER turns_admission_stage BEFORE UPDATE OF status,started_at ON turns
BEGIN
  SELECT RAISE(ABORT, 'This thread is still preparing its worktree.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND preparation_fingerprint IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is rewinding. Wait for it to finish.')
    WHERE NEW.status='running' AND EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND rewind_pending_id IS NOT NULL);
END;

CREATE TRIGGER turns_admission_requeue BEFORE UPDATE OF status ON turns
BEGIN
  SELECT RAISE(ABORT, 'This thread is moving. Try again in a moment.')
    WHERE NEW.status IN ('queued','running') AND OLD.status IS NOT NEW.status AND EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND (transfer_pending_id IS NOT NULL OR moved_to IS NOT NULL));
  SELECT RAISE(ABORT, 'worktree removed or cleanup in progress')
    WHERE NEW.status IN ('queued','running') AND EXISTS (SELECT 1 FROM worktrees w JOIN threads t ON t.worktree_id=w.id
      WHERE t.id=NEW.thread_id AND (w.removed_at IS NOT NULL OR w.removal_token IS NOT NULL));
  UPDATE worktrees SET last_used_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
    WHERE id=(SELECT worktree_id FROM threads WHERE id=NEW.thread_id) AND NEW.status IN ('queued','running');
END;

CREATE TRIGGER goals_admission_insert BEFORE INSERT ON goals
BEGIN
  SELECT RAISE(ABORT, 'This thread is still preparing its worktree.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND preparation_fingerprint IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is rewinding. Wait for it to finish.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND rewind_pending_id IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is moving to another worker. Try again in a moment.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND transfer_pending_id IS NOT NULL);
  SELECT RAISE(ABORT, 'worktree removed or cleanup in progress')
    WHERE NEW.status NOT IN ('achieved','cancelled') AND EXISTS (SELECT 1 FROM worktrees w JOIN threads t ON t.worktree_id=w.id
      WHERE t.id=NEW.thread_id AND (w.removed_at IS NOT NULL OR w.removal_token IS NOT NULL));
  UPDATE worktrees SET last_used_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
    WHERE id=(SELECT worktree_id FROM threads WHERE id=NEW.thread_id) AND NEW.status NOT IN ('achieved','cancelled');
END;

CREATE TRIGGER goals_admission_update BEFORE UPDATE OF status ON goals
BEGIN
  SELECT RAISE(ABORT, 'This thread is still preparing its worktree.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND preparation_fingerprint IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is rewinding. Wait for it to finish.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND rewind_pending_id IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is moving to another worker. Try again in a moment.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND transfer_pending_id IS NOT NULL);
  SELECT RAISE(ABORT, 'worktree removed or cleanup in progress')
    WHERE NEW.status NOT IN ('achieved','cancelled') AND EXISTS (SELECT 1 FROM worktrees w JOIN threads t ON t.worktree_id=w.id
      WHERE t.id=NEW.thread_id AND (w.removed_at IS NOT NULL OR w.removal_token IS NOT NULL));
  UPDATE worktrees SET last_used_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
    WHERE id=(SELECT worktree_id FROM threads WHERE id=NEW.thread_id) AND NEW.status NOT IN ('achieved','cancelled');
END;

CREATE TRIGGER schedules_admission_insert BEFORE INSERT ON schedules
BEGIN
  SELECT RAISE(ABORT, 'thread is archived or deleted')
    WHERE NEW.thread_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND archived_at IS NULL AND deleted_at IS NULL);
  SELECT RAISE(ABORT, 'This thread is still preparing its worktree.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND preparation_fingerprint IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is rewinding. Wait for it to finish.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND rewind_pending_id IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is moving to another worker. Try again in a moment.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND (transfer_pending_id IS NOT NULL OR moved_to IS NOT NULL));
END;

CREATE TRIGGER schedules_admission_status BEFORE UPDATE OF status ON schedules
BEGIN
  SELECT RAISE(ABORT, 'This thread is still preparing its worktree.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND preparation_fingerprint IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is rewinding. Wait for it to finish.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND rewind_pending_id IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is moving to another worker. Try again in a moment.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND transfer_pending_id IS NOT NULL);
END;

CREATE TRIGGER schedules_update_require_visible BEFORE UPDATE OF thread_id ON schedules
BEGIN
  SELECT RAISE(ABORT, 'thread is archived or deleted')
    WHERE NEW.thread_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND archived_at IS NULL AND deleted_at IS NULL);
END;

CREATE TRIGGER steers_admission BEFORE INSERT ON turn_steers
BEGIN
  SELECT RAISE(ABORT, 'This thread is still preparing its worktree.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND preparation_fingerprint IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is rewinding. Wait for it to finish.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND rewind_pending_id IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is moving to another worker. Try again in a moment.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND transfer_pending_id IS NOT NULL);
  SELECT RAISE(ABORT, 'canopy: this thread is moving to another computer')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND moved_to IS NOT NULL);
END;

CREATE TRIGGER agent_calls_admission BEFORE INSERT ON agent_bus_calls
WHEN NEW.status <> 'failed'
BEGIN
  SELECT RAISE(ABORT, 'This message has been rewound.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.source_thread_id AND rewind_pending_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM turns WHERE id=NEW.source_turn_id AND rewind_id IS NOT NULL);
  SELECT RAISE(ABORT, 'This thread is moving to another worker. Try again in a moment.')
    WHERE EXISTS (SELECT 1 FROM threads WHERE id=NEW.source_thread_id AND transfer_pending_id IS NOT NULL);
END;

CREATE TRIGGER worker_command_sandbox_profile_insert BEFORE INSERT ON worker_commands
WHEN NEW.kind IN ('createThread','startTurn','steerTurn','setGoal','rewindThread','updateTurnPermissions') AND NEW.status IN ('pending','delivered')
BEGIN
  SELECT RAISE(ABORT, 'This command cannot run with the selected sandbox profile.')
    WHERE EXISTS (SELECT 1 FROM threads t WHERE t.id=NEW.thread_id
      AND nullif(t.settings->'sandboxProfile','null') IS NOT NULL
      AND (NEW.kind NOT IN ('createThread','startTurn') OR NEW.sandbox_digest IS NULL
        OR NEW.sandbox_digest IS NOT t.settings->>'$.sandboxProfile.digest'));
END;

CREATE TRIGGER worker_command_sandbox_profile_update BEFORE UPDATE OF status ON worker_commands
WHEN NEW.kind IN ('createThread','startTurn','steerTurn','setGoal','rewindThread','updateTurnPermissions') AND NEW.status='delivered'
BEGIN
  SELECT RAISE(ABORT, 'This command cannot run with the selected sandbox profile.')
    WHERE EXISTS (SELECT 1 FROM threads t WHERE t.id=NEW.thread_id
      AND nullif(t.settings->'sandboxProfile','null') IS NOT NULL
      AND (NEW.kind NOT IN ('createThread','startTurn') OR NEW.sandbox_digest IS NULL
        OR NEW.sandbox_digest IS NOT t.settings->>'$.sandboxProfile.digest'));
END;

CREATE TRIGGER worker_commands_turn_provider AFTER INSERT ON worker_commands
WHEN NEW.kind='startTurn' AND NEW.status='pending'
BEGIN
  SELECT RAISE(ABORT, 'This turn requires its prepared provider session and context.')
    WHERE EXISTS (SELECT 1 FROM turns u WHERE u.id=NEW.turn_id AND u.provider_switch IS NOT NULL)
      AND (NEW.turn_id IS NOT canopy_current_setting('canopy.provider_switch_start') OR NOT EXISTS (
        SELECT 1 FROM thread_provider_switches s JOIN threads t ON t.id=s.thread_id
        WHERE s.id=NEW.turn_id AND t.id=NEW.thread_id AND t.provider_binding_id=s.id AND s.state='completed'
          AND (t.provider,coalesce(nullif(t.provider_profile_id,''),'native'),t.provider_thread_id)
            = (s.target_provider,coalesce(nullif(s.target_profile_id,''),'native'),s.target_session_id)));
  UPDATE turns SET (provider,provider_profile_id,provider_session_id)=(
    SELECT provider,coalesce(nullif(provider_profile_id,''),'native'),provider_thread_id FROM threads WHERE id=NEW.thread_id
  ) WHERE id=NEW.turn_id AND thread_id=NEW.thread_id;
END;

CREATE TRIGGER turns_bind_executor_insert AFTER INSERT ON turns
BEGIN
  INSERT INTO canopy_replication_adjustments VALUES('turns',NEW.id,'turns_bind_executor_insert');
  UPDATE turns SET (provider,provider_profile_id,provider_session_id)=(
    SELECT
      CASE WHEN NEW.provider IS NULL AND (NEW.status<>'queued' OR NEW.started_at IS NOT NULL) THEN t.provider ELSE NEW.provider END,
      CASE WHEN NEW.provider IS NULL AND (NEW.status<>'queued' OR NEW.started_at IS NOT NULL)
        THEN coalesce(nullif(t.provider_profile_id,''),'native') ELSE NEW.provider_profile_id END,
      CASE WHEN NEW.provider IS NULL OR (NEW.provider,NEW.provider_profile_id)=(t.provider,coalesce(nullif(t.provider_profile_id,''),'native'))
        THEN t.provider_thread_id ELSE NULL END
    FROM threads t WHERE t.id=NEW.thread_id
  ) WHERE id=NEW.id;
  DELETE FROM canopy_replication_adjustments WHERE table_name='turns' AND entity_id=NEW.id AND reason='turns_bind_executor_insert';
END;

CREATE TRIGGER turns_bind_executor_start AFTER UPDATE OF status,started_at ON turns
WHEN (NEW.started_at IS NOT NULL AND OLD.started_at IS NULL)
  OR (OLD.provider_turn_ref IS NULL AND NEW.provider_turn_ref IS NOT NULL AND NEW.status='running')
BEGIN
  INSERT INTO canopy_replication_adjustments VALUES('turns',NEW.id,'turns_bind_executor_start');
  UPDATE turns SET (provider,provider_profile_id,provider_session_id)=(
    SELECT
      CASE WHEN NEW.provider IS NULL AND (NEW.status<>'queued' OR NEW.started_at IS NOT NULL) THEN t.provider ELSE NEW.provider END,
      CASE WHEN NEW.provider IS NULL AND (NEW.status<>'queued' OR NEW.started_at IS NOT NULL)
        THEN coalesce(nullif(t.provider_profile_id,''),'native') ELSE NEW.provider_profile_id END,
      CASE WHEN NEW.provider IS NULL OR (NEW.provider,NEW.provider_profile_id)=(t.provider,coalesce(nullif(t.provider_profile_id,''),'native'))
        THEN t.provider_thread_id ELSE OLD.provider_session_id END
    FROM threads t WHERE t.id=NEW.thread_id
  ) WHERE id=NEW.id;
  DELETE FROM canopy_replication_adjustments WHERE table_name='turns' AND entity_id=NEW.id AND reason='turns_bind_executor_start';
END;
