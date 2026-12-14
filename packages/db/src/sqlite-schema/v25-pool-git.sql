-- One repository-scoped deploy identity per project. The installer identity is deliberately separate.
CREATE TABLE worker_pool_git (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id),
  project_id TEXT COLLATE NOCASE NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revision TEXT NOT NULL CHECK (canopy_uuid(revision)),
  public_key TEXT NOT NULL,
  private_key BLOB NOT NULL,
  url TEXT NOT NULL,
  branch TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY(owner_user_id,project_id),
  CHECK ((url='' AND branch='' AND fingerprint='') OR (url<>'' AND branch<>'' AND fingerprint<>''))
) STRICT;

ALTER TABLE worker_pool_leases ADD COLUMN git_head TEXT NOT NULL DEFAULT ''
  CHECK (git_head='' OR (length(git_head)=40 AND git_head NOT GLOB '*[^0-9a-f]*'
    AND request_id IS NOT NULL AND include_changes=0));
