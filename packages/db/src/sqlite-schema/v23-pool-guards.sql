-- Polling an idle lease must not walk the history of unrelated threads or bots.
CREATE INDEX worker_pool_open_calls ON agent_bus_calls (source_thread_id,target_thread_id)
  WHERE status='requested' OR notify_status IN ('pending','steering');
CREATE INDEX worker_pool_open_bots ON bot_harness_turns (worker_id) WHERE finished_at IS NULL;
CREATE INDEX worker_pool_interactions ON interaction_requests (thread_id,coalesce(answered_at,created_at));

CREATE TRIGGER worker_pool_copy BEFORE INSERT ON workspace_copies
WHEN EXISTS (
  SELECT 1 FROM worker_pool_leases l WHERE l.worker_id=NEW.worker_id AND
    (l.state<>'copying' OR l.id<>NEW.id OR l.owner_user_id<>NEW.owner_user_id
      OR l.project_id IS NOT NEW.project_id OR l.source_workspace_id IS NOT NEW.source_ref)
)
BEGIN
  SELECT RAISE(ABORT,'This worker can only receive the project copy requested for it.');
END;

-- listProjects maintains one system scratch directory per worker. It cannot host a pool thread.
CREATE TRIGGER worker_pool_workspace BEFORE INSERT ON project_workspaces
WHEN EXISTS (
  SELECT 1 FROM worker_pool_leases l JOIN projects p ON p.id=NEW.project_id
  WHERE l.worker_id=NEW.worker_id AND (p.owner_user_id<>l.owner_user_id OR
    (p.kind<>'scratch' AND (l.state<>'copying' OR l.project_id IS NOT NEW.project_id
      OR (l.workspace_id IS NOT NULL AND l.workspace_id<>NEW.id)
      OR NOT EXISTS (SELECT 1 FROM workspace_copies c WHERE c.id=l.id AND c.worker_id=l.worker_id
        AND c.status='committed' AND c.directory=NEW.root_path)
      OR EXISTS (SELECT 1 FROM project_workspaces w WHERE w.worker_id=NEW.worker_id AND w.project_id=NEW.project_id))))
)
BEGIN
  SELECT RAISE(ABORT,'This worker is reserved for its assigned project workspace.');
END;

CREATE TRIGGER worker_pool_workspace_change BEFORE UPDATE OF worker_id,project_id,root_path ON project_workspaces
WHEN EXISTS (SELECT 1 FROM worker_pool_leases WHERE worker_id IN (NEW.worker_id,OLD.worker_id))
  AND (OLD.worker_id<>NEW.worker_id OR OLD.project_id<>NEW.project_id OR
    (OLD.root_path<>NEW.root_path AND NOT EXISTS (SELECT 1 FROM projects WHERE id=NEW.project_id AND kind='scratch')))
BEGIN
  SELECT RAISE(ABORT,'The workspace assigned to this pool worker cannot change.');
END;

CREATE TRIGGER worker_pool_thread BEFORE INSERT ON threads
WHEN EXISTS (
  SELECT 1 FROM worker_pool_leases l WHERE l.worker_id=NEW.worker_id AND
    (l.state<>'ready' OR l.owner_user_id<>NEW.owner_user_id OR l.project_id IS NOT NEW.project_id
     OR l.workspace_id IS NOT NEW.workspace_id OR l.provider<>NEW.provider
     OR l.profile_id IS NOT NEW.provider_profile_id)
)
BEGIN
  SELECT RAISE(ABORT,'Choose the assigned workspace and profile on a ready pool worker.');
END;

-- Also covers a thread moved to this worker and an existing thread switching providers.
CREATE TRIGGER worker_pool_thread_change
BEFORE UPDATE OF worker_id,workspace_id,project_id,owner_user_id,provider,provider_profile_id ON threads
WHEN EXISTS (
  SELECT 1 FROM worker_pool_leases l WHERE l.worker_id=NEW.worker_id AND
    (l.state<>'ready' OR l.owner_user_id<>NEW.owner_user_id OR l.project_id IS NOT NEW.project_id
     OR l.workspace_id IS NOT NEW.workspace_id OR l.provider<>NEW.provider
     OR l.profile_id IS NOT NEW.provider_profile_id)
)
BEGIN
  SELECT RAISE(ABORT,'Choose the assigned workspace and profile on a ready pool worker.');
END;

-- Existing threads can queue a wake-up. A claim to run must wait for the worker to become ready.
CREATE TRIGGER worker_pool_turn BEFORE INSERT ON turns
WHEN NEW.status IN ('queued','running') AND EXISTS (
  SELECT 1 FROM threads t JOIN worker_pool_leases l ON l.worker_id=t.worker_id WHERE t.id=NEW.thread_id
    AND l.state<>'ready' AND NOT (NEW.status='queued' AND l.state IN ('stopped','starting'))
)
BEGIN
  SELECT RAISE(ABORT,'Wait for the pool worker to be ready.');
END;

CREATE TRIGGER worker_pool_turn_change BEFORE UPDATE OF status ON turns
WHEN OLD.status<>NEW.status AND NEW.status IN ('queued','running') AND EXISTS (
  SELECT 1 FROM threads t JOIN worker_pool_leases l ON l.worker_id=t.worker_id WHERE t.id=NEW.thread_id
    AND l.state<>'ready' AND NOT (NEW.status='queued' AND l.state IN ('stopped','starting'))
)
BEGIN
  SELECT RAISE(ABORT,'Wait for the pool worker to be ready.');
END;

CREATE TRIGGER worker_pool_command BEFORE INSERT ON worker_commands
WHEN NEW.status IN ('pending','delivered') AND NEW.kind<>'unloadThread' AND EXISTS (
  SELECT 1 FROM worker_pool_leases WHERE worker_id=NEW.worker_id AND state IN ('recovering','deleting','deleted')
)
BEGIN
  SELECT RAISE(ABORT,'This pool worker is being retired.');
END;
