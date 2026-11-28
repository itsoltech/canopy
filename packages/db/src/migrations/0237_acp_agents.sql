-- A configured ACP executable belongs to one owner. There is no default executable or native profile.
SET CONSTRAINTS ALL IMMEDIATE;

ALTER TABLE agents DROP CONSTRAINT agents_provider_check, DROP CONSTRAINT agents_kind_provider;
ALTER TABLE agents ADD CONSTRAINT agents_provider_check CHECK (
  provider IN ('claude','codex','grok','antigravity','acp','anthropic','openai')
), ADD CONSTRAINT agents_kind_provider CHECK (
  (kind='sdk' AND provider IN ('claude','codex','grok','antigravity','acp'))
  OR (kind='chat' AND provider IN ('anthropic','openai'))
);

ALTER TABLE threads DROP CONSTRAINT threads_provider_check, DROP CONSTRAINT threads_runtime_placement;
ALTER TABLE threads ADD CONSTRAINT threads_provider_check CHECK (
  provider IN ('claude','codex','grok','antigravity','acp','anthropic','openai')
), ADD CONSTRAINT threads_runtime_placement CHECK (
  (runtime='worker' AND provider IN ('claude','codex','grok','antigravity','acp')
    AND worker_id IS NOT NULL AND workspace_id IS NOT NULL AND (cwd IS NOT NULL OR preparation_fingerprint IS NOT NULL))
  OR (runtime='gateway' AND provider IN ('anthropic','openai') AND worker_id IS NULL
    AND workspace_id IS NULL AND cwd IS NULL AND provider_profile_id IS NULL)
), ADD CONSTRAINT threads_acp_profile CHECK (
  provider <> 'acp' OR (provider_profile_id IS NOT NULL AND provider_profile_id NOT IN ('','native'))
);

-- Different ACP executables can assign the same opaque session ID on the same worker.
DROP INDEX threads_provider_thread;
CREATE UNIQUE INDEX threads_provider_thread ON threads (worker_id, provider, provider_thread_id)
  WHERE provider_thread_id IS NOT NULL AND provider <> 'acp';
CREATE UNIQUE INDEX threads_acp_session ON threads (worker_id, provider_profile_id, provider_thread_id)
  WHERE provider_thread_id IS NOT NULL AND provider='acp';

ALTER TABLE provider_instances DROP CONSTRAINT provider_instances_harness_check;
ALTER TABLE provider_instances ADD CONSTRAINT provider_instances_harness_check CHECK (
  harness IN ('claude','codex','grok','antigravity','acp')
), ADD CONSTRAINT provider_instances_acp_native CHECK (
  harness <> 'acp' OR (kind='native' AND proxy_id IS NULL AND created_by IS NOT NULL AND id <> 'native'
    AND coalesce(btrim(runtime->>'binaryPath'),'') <> '' AND runtime - ARRAY['binaryPath','launchArgs']='{}'::jsonb)
);

ALTER TABLE provider_instance_workers ADD CONSTRAINT provider_instance_workers_acp_native CHECK (
  harness <> 'acp' OR (proxy_id IS NULL AND overrides - ARRAY['binaryPath','launchArgs','env']='{}'::jsonb)
);

-- A worker configured exclusively for API keys must retain its device-login policy if an owner later assigns ACP.
WITH keys_only AS (
  SELECT worker_id FROM worker_configs c, LATERAL (VALUES (config->'claude'),(config->'codex'),
    (config->'grok'),(config->'antigravity')) providers(p)
  WHERE NOT config ? 'acp' AND p->>'enabled'='true' GROUP BY worker_id
  HAVING bool_and(coalesce(p->>'deviceLogin','') IN ('DEVICE_LOGIN_NONE','2'))
)
UPDATE worker_configs c SET version=c.version+1, updated_at=now(),
  config=c.config || jsonb_build_object('version',(c.version+1)::text,'acp',jsonb_build_object('deviceLogin','DEVICE_LOGIN_NONE'))
FROM keys_only k WHERE c.worker_id=k.worker_id;
