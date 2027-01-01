-- Existing requests retain their original snapshot or manual SSH checkout.
ALTER TABLE worker_pool_leases ADD COLUMN automation_kind TEXT NOT NULL DEFAULT ''
  CHECK (automation_kind IN ('','bot','agent'));
ALTER TABLE worker_pool_leases ADD COLUMN automation_id TEXT NOT NULL DEFAULT ''
  CHECK ((automation_kind='' AND automation_id='') OR
    (automation_kind<>'' AND canopy_uuid(automation_id) AND request_id IS NOT NULL AND include_changes=0));
ALTER TABLE worker_pool_leases ADD COLUMN automation_grant TEXT NOT NULL DEFAULT ''
  CHECK (automation_grant='' OR (automation_kind<>'' AND canopy_uuid(automation_grant)));
ALTER TABLE worker_pool_leases ADD COLUMN git_branch TEXT NOT NULL DEFAULT ''
  CHECK ((git_branch='' AND (git_head='' OR automation_kind='')) OR
    (git_branch<>'' AND git_head<>'' AND automation_grant<>''));
ALTER TABLE worker_pool_leases ADD COLUMN max_task_usd REAL NOT NULL DEFAULT 0
  CHECK (max_task_usd=0 OR (max_task_usd>0 AND automation_kind<>''));
