ALTER TABLE turns DROP CONSTRAINT turns_provider_not_queued;
ALTER TABLE turns ADD CONSTRAINT turns_provider_not_queued CHECK (
  status <> 'queued' OR trigger NOT IN ('provider', 'recovery') OR
  trigger = 'recovery' AND coalesce(resume_reason IN ('worker_oom', 'provider_quota', 'worker_update'), FALSE)
);

CREATE UNIQUE INDEX turns_one_worker_update_recovery ON turns (resumes_turn_id)
  WHERE trigger = 'recovery' AND resume_reason = 'worker_update';

-- A turn can run on a different worker from the update target. Outbox cleanup is independent.
CREATE TABLE worker_update_interrupts (
  command_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(command_id)),
  worker_id TEXT COLLATE NOCASE NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  thread_id TEXT COLLATE NOCASE NOT NULL,
  turn_id TEXT COLLATE NOCASE NOT NULL,
  interrupt_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(interrupt_id)),
  PRIMARY KEY (command_id, turn_id),
  FOREIGN KEY (owner_user_id, thread_id) REFERENCES threads(owner_user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (turn_id, thread_id) REFERENCES turns(id, thread_id) ON DELETE CASCADE
) STRICT;

CREATE INDEX worker_update_interrupts_turn ON worker_update_interrupts (turn_id);
