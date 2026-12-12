ALTER TABLE github_pull_requests ADD COLUMN reviewed_sha TEXT NOT NULL DEFAULT ''
  CONSTRAINT github_pull_requests_reviewed_sha_check
  CHECK (reviewed_sha = '' OR reviewed_sha REGEXP '^[0-9a-f]{40}$');
