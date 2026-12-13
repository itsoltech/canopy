ALTER TABLE threads ADD COLUMN policy_paused_turn_id TEXT COLLATE NOCASE
  CHECK (policy_paused_turn_id IS NULL OR canopy_uuid(policy_paused_turn_id));
