CREATE TABLE autoresearch_threads (
  owner_user_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(owner_user_id)),
  thread_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(thread_id)),
  run_id TEXT COLLATE NOCASE CHECK (run_id IS NULL OR canopy_uuid(run_id)),
  role TEXT NOT NULL CHECK (role IN ('planner','researcher','implementer','reviewer')),
  worktree_id TEXT COLLATE NOCASE CHECK (worktree_id IS NULL OR canopy_uuid(worktree_id)),
  archive_done INTEGER NOT NULL DEFAULT 0 CHECK (archive_done IN (0,1)),
  CHECK ((role='planner')=(run_id IS NULL)),
  PRIMARY KEY (owner_user_id,thread_id),
  FOREIGN KEY (owner_user_id,thread_id) REFERENCES threads(owner_user_id,id) ON DELETE CASCADE,
  FOREIGN KEY (owner_user_id,run_id) REFERENCES autoresearch_runs(owner_user_id,id) ON DELETE CASCADE
) STRICT;

CREATE INDEX autoresearch_threads_run ON autoresearch_threads(owner_user_id,run_id,role);
CREATE INDEX autoresearch_threads_pending ON autoresearch_threads(owner_user_id,run_id,thread_id)
  WHERE archive_done=0;
CREATE INDEX autoresearch_threads_tree ON autoresearch_threads(worktree_id)
  WHERE worktree_id IS NOT NULL;

-- v41 stored the original worktree only for planning. A run thread may have
-- switched worktrees within the same workspace. Never adopt its current tree.
-- Repeated turns of the same plan count once. Reject conflicting claims before
-- filtering by placement, even if only one of them matches the thread today.
WITH claims(owner,thread,run_id,role,project,workspace,worker,tree,consistent) AS (
  SELECT r.owner_user_id, lower(j.value), r.id,
    CASE j.key WHEN 'threadId' THEN 'researcher' WHEN 'reviewThreadId' THEN 'reviewer'
      WHEN 'implementerThreadId' THEN 'implementer' END,
    r.project_id, r.state_json->>'$.run.config.workspaceId', r.state_json->>'workerId', NULL,
    r.id=r.state_json->>'$.run.id' AND r.project_id=r.state_json->>'$.run.config.projectId'
      AND r.state_json->>'$.run.config.scenarioPath' IS NULL
  FROM autoresearch_runs r CROSS JOIN json_each(r.state_json,'$.run') j
  WHERE j.key IN ('threadId','reviewThreadId','implementerThreadId') AND j.type='text' AND j.value<>''
  UNION ALL
  SELECT DISTINCT p.owner_user_id, lower(p.thread_id), NULL, 'planner',
    lower(p.config_json->>'$.input.config.projectId'), lower(p.config_json->>'$.input.config.workspaceId'),
    lower(p.config_json->>'workerId'), nullif(lower(p.config_json->>'worktreeId'),''),
    coalesce(lower(p.config_json->>'$.input.threadId'),p.thread_id)=p.thread_id
  FROM autoresearch_plans p
), candidates AS (
  SELECT *, count(*) OVER (PARTITION BY owner,thread) AS links FROM claims
)
INSERT INTO autoresearch_threads(owner_user_id,thread_id,run_id,role,worktree_id,archive_done)
SELECT t.owner_user_id,t.id,c.run_id,c.role,c.tree,c.role='planner' OR t.archived_at IS NOT NULL
FROM candidates c
JOIN threads t ON t.owner_user_id=c.owner AND t.id=c.thread
JOIN projects p ON p.owner_user_id=t.owner_user_id AND p.id=t.project_id
JOIN workers w ON w.owner_user_id=t.owner_user_id AND w.id=t.worker_id
WHERE c.links=1 AND c.consistent
  AND t.project_id=c.project AND t.workspace_id=c.workspace AND t.worker_id=c.worker
  AND t.kind='main' AND t.origin='user' AND t.fork_source_thread_id IS NULL
  AND t.deleted_at IS NULL AND t.moved_to IS NULL
  AND (c.role<>'planner' OR t.worktree_id IS c.tree);

-- Cleanup can outlive the run, its project and the worker registration.
CREATE TABLE autoresearch_cleanup (
  owner_user_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(owner_user_id)) REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(project_id)),
  worker_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(worker_id)),
  kind TEXT NOT NULL CHECK (kind IN ('asset','scenario')),
  resource TEXT NOT NULL CHECK (length(resource)>0),
  bytes INTEGER NOT NULL CHECK (bytes>=0),
  root_path TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(created_at,6)),
  PRIMARY KEY (owner_user_id,project_id,worker_id,kind,resource)
) STRICT;

-- The runner reads a page by rowid for the owner's connected workers.
CREATE INDEX autoresearch_cleanup_pending ON autoresearch_cleanup(owner_user_id,worker_id);

CREATE TABLE autoresearch_deleted (
  owner_user_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(owner_user_id)) REFERENCES users(id) ON DELETE CASCADE,
  id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(id)),
  PRIMARY KEY (owner_user_id,id)
) STRICT, WITHOUT ROWID;

-- A delayed retry of Start must never recreate a deleted run.
CREATE TRIGGER autoresearch_prevent_restart BEFORE INSERT ON autoresearch_runs
WHEN EXISTS (SELECT 1 FROM autoresearch_deleted WHERE owner_user_id=NEW.owner_user_id AND id=NEW.id)
BEGIN
  SELECT RAISE(ABORT,'This research run was deleted. Start a new run.');
END;

-- Retain the checkout's identity for retries after the thread and run disappear.
CREATE UNIQUE INDEX worktrees_owner_id ON worktrees(owner_user_id,id);

CREATE TABLE autoresearch_worktrees (
  worktree_id TEXT COLLATE NOCASE PRIMARY KEY CHECK (canopy_uuid(worktree_id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(owner_user_id)) REFERENCES users(id) ON DELETE CASCADE,
  thread_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(thread_id)),
  branch TEXT NOT NULL,
  base_commit TEXT NOT NULL,
  path TEXT NOT NULL,
  next_attempt_at INTEGER NOT NULL CHECK (next_attempt_at>=0),
  FOREIGN KEY (owner_user_id,worktree_id) REFERENCES worktrees(owner_user_id,id) ON DELETE CASCADE
) STRICT;

CREATE INDEX autoresearch_worktrees_due ON autoresearch_worktrees(owner_user_id,next_attempt_at);
