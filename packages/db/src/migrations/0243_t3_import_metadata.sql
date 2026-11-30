ALTER TABLE thread_imports ADD COLUMN source_agent text, ADD COLUMN source_branch text;

-- A T3 ACP history has no executable profile or upstream session. The existing deferred FK requires
-- a corresponding read-only import receipt before this transaction can commit.
ALTER TABLE threads DROP CONSTRAINT threads_acp_profile,
  ADD CONSTRAINT threads_acp_profile CHECK (
    CASE WHEN imported_acp_agent IS NOT NULL THEN
      imported_acp_agent IN ('pi','oh-my-pi','t3') AND provider='acp' AND provider_profile_id IS NULL AND provider_thread_id IS NULL
    ELSE provider <> 'acp' OR (provider_profile_id IS NOT NULL AND provider_profile_id NOT IN ('','native')) END
  );

ALTER TABLE import_library_items DROP CONSTRAINT import_library_items_agent_cli_check,
  ADD CONSTRAINT import_library_items_agent_cli_check CHECK (
    agent_cli IN ('claude','codex','grok','pi','oh-my-pi','antigravity') OR (agent_cli='t3' AND kind='setting')
  );
