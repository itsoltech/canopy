ALTER TABLE import_items DROP CONSTRAINT import_items_agent_cli_check,
  ADD CONSTRAINT import_items_agent_cli_check CHECK (
    agent_cli IN ('claude','codex','grok') OR (
      agent_cli IN ('pi','oh-my-pi','antigravity','t3') AND target->>'mode' IS NOT DISTINCT FROM 'history'
      AND (agent_cli <> 't3' OR base IS NULL)
    )
  );

ALTER TABLE thread_imports DROP CONSTRAINT thread_imports_agent_cli_check,
  ADD CONSTRAINT thread_imports_agent_cli_check CHECK (
    agent_cli IN ('claude','codex','grok') OR (agent_cli IN ('pi','oh-my-pi','antigravity','t3') AND mode='history')
  );
