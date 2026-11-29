ALTER TABLE user_settings ADD COLUMN inactivity_archive_changed_at timestamptz;
ALTER TABLE threads ADD COLUMN inactivity_archive_reopened_at timestamptz;

ALTER TABLE threads DROP CONSTRAINT threads_archived_by_check;
ALTER TABLE threads ADD CONSTRAINT threads_archived_by_check
  CHECK (archived_by IN ('user', 'agent', 'cascade', 'merge', 'inactivity')) NOT VALID;
