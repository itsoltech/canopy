ALTER TABLE turns DROP CONSTRAINT turns_provider_not_queued;
ALTER TABLE turns ADD CONSTRAINT turns_provider_not_queued CHECK (
  status <> 'queued' OR trigger NOT IN ('provider', 'recovery') OR
  trigger = 'recovery' AND coalesce(resume_reason IN ('worker_oom', 'provider_quota'), FALSE)
);

ALTER TABLE turns ADD COLUMN quota_wait_until TEXT
  CHECK (quota_wait_until IS NULL OR canopy_timestamp(quota_wait_until, 6));

CREATE UNIQUE INDEX turns_one_provider_quota_recovery ON turns (resumes_turn_id)
  WHERE trigger = 'recovery' AND resume_reason = 'provider_quota';
CREATE INDEX turns_quota_wait_due ON turns (quota_wait_until, thread_id)
  WHERE status = 'queued' AND quota_wait_until IS NOT NULL;
