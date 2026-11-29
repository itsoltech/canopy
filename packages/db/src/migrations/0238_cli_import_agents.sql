ALTER TABLE import_items DROP CONSTRAINT import_items_agent_cli_check,
  ADD CONSTRAINT import_items_agent_cli_check CHECK (
    agent_cli IN ('claude','codex','grok') OR
    (agent_cli IN ('pi','oh-my-pi','antigravity') AND target->>'mode' IS NOT DISTINCT FROM 'history')
  );
ALTER TABLE import_library_items DROP CONSTRAINT import_library_items_agent_cli_check,
  ADD CONSTRAINT import_library_items_agent_cli_check CHECK (
    agent_cli IN ('claude','codex','grok','pi','oh-my-pi','antigravity')
  );
ALTER TABLE thread_imports DROP CONSTRAINT thread_imports_agent_cli_check,
  ADD CONSTRAINT thread_imports_agent_cli_check CHECK (
    agent_cli IN ('claude','codex','grok') OR (agent_cli IN ('pi','oh-my-pi','antigravity') AND mode='history')
  ),
  ADD UNIQUE (thread_id, agent_cli);

-- An ACP transcript can predate any configured executable. Only a read-only import of that exact CLI
-- may omit the ACP instance. The import receipt is written immediately after its thread in the same transaction.
ALTER TABLE threads ADD COLUMN imported_acp_agent text,
  ADD CONSTRAINT threads_acp_import FOREIGN KEY (id, imported_acp_agent)
    REFERENCES thread_imports(thread_id, agent_cli) DEFERRABLE INITIALLY DEFERRED,
  DROP CONSTRAINT threads_acp_profile,
  ADD CONSTRAINT threads_acp_profile CHECK (
    CASE WHEN imported_acp_agent IS NOT NULL THEN
      imported_acp_agent IN ('pi','oh-my-pi') AND provider='acp' AND provider_profile_id IS NULL AND provider_thread_id IS NULL
    ELSE provider <> 'acp' OR (provider_profile_id IS NOT NULL AND provider_profile_id NOT IN ('','native')) END
  );
