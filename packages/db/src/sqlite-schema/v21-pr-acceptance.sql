-- Token rotation and a new head change what can be verified, but keep the account's history.
CREATE TABLE github_pr_acceptance_history (
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  thread_id TEXT COLLATE NOCASE NOT NULL,
  pull_request_id TEXT COLLATE NOCASE NOT NULL,
  account_id TEXT COLLATE NOCASE NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload) = 'object'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp(created_at, 6)),
  PRIMARY KEY (owner_user_id, thread_id, pull_request_id, account_id, revision),
  FOREIGN KEY (owner_user_id, thread_id, pull_request_id)
    REFERENCES thread_pull_requests(owner_user_id, thread_id, pull_request_id) ON DELETE CASCADE,
  FOREIGN KEY (owner_user_id, account_id) REFERENCES github_accounts(owner_user_id, id) ON DELETE CASCADE
) STRICT;

CREATE INDEX github_pr_acceptance_account ON github_pr_acceptance_history (owner_user_id, account_id);

-- Retention keeps the thread identity and its pull request links after removing thread content.
CREATE TRIGGER github_pr_acceptance_purge AFTER UPDATE OF purged_at ON threads
WHEN OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL BEGIN
  DELETE FROM github_pr_acceptance_history WHERE owner_user_id=NEW.owner_user_id AND thread_id=NEW.id;
END;

-- Only a newly recorded review can create this pointer. A -> B -> A cannot renew it,
-- even when the owner never opened the card at B. The revision itself stays immutable.
CREATE TABLE github_pr_acceptance_heads (
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  thread_id TEXT COLLATE NOCASE NOT NULL,
  pull_request_id TEXT COLLATE NOCASE NOT NULL,
  account_id TEXT COLLATE NOCASE NOT NULL,
  revision INTEGER NOT NULL,
  head_sha TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, account_id, pull_request_id, thread_id),
  FOREIGN KEY (owner_user_id, thread_id, pull_request_id, account_id, revision)
    REFERENCES github_pr_acceptance_history(owner_user_id, thread_id, pull_request_id, account_id, revision) ON DELETE CASCADE
) STRICT;

CREATE TRIGGER github_pr_acceptance_record AFTER INSERT ON github_pr_acceptance_history BEGIN
  INSERT INTO github_pr_acceptance_heads(owner_user_id, thread_id, pull_request_id, account_id, revision, head_sha)
  VALUES(NEW.owner_user_id, NEW.thread_id, NEW.pull_request_id, NEW.account_id, NEW.revision, NEW.payload->>'headSha')
  ON CONFLICT DO UPDATE SET revision=excluded.revision, head_sha=excluded.head_sha;
END;

-- Cache insertion only acquires a lease. Both full summaries and polled headers update payload.
CREATE TRIGGER github_pr_acceptance_head_changed AFTER UPDATE OF payload ON github_pr_cache
WHEN NEW.cache_key GLOB 'summary:*' AND length(NEW.payload->>'$.summary.headSha') IN (40,64)
  AND NEW.payload->>'$.summary.headSha' NOT GLOB '*[^a-f0-9]*'
  AND NEW.payload->>'$.summary.headSha' IS NOT OLD.payload->>'$.summary.headSha' BEGIN
  DELETE FROM github_pr_acceptance_heads
  WHERE owner_user_id=NEW.owner_user_id AND account_id=NEW.account_id
    AND pull_request_id=NEW.payload->>'$.summary.ref.id' AND head_sha<>NEW.payload->>'$.summary.headSha';
END;
