CREATE TRIGGER bot_trigger_provider_limit AFTER UPDATE OF snapshot ON provider_usage
WHEN OLD.account_key IS NEW.account_key AND OLD.config_version=NEW.config_version AND NEW.provider IN (1,2,3)
BEGIN
  INSERT INTO canopy_bot_trigger_occurrence
  SELECT owner,'provider.limit',receipt || ':' || replace(rtrim(rtrim(substr(NEW.observed_at,1,26),'0'),'.'),'T',' ') || '+00',
    json_object('scope',json_object('worker',NEW.worker_id,'profile',profile),
      'fields',json_object('window',window_key,'used_percent',used),
      'previous',json_object('used_percent',previous,'observed_at',
        unixepoch(substr(OLD.observed_at,1,19) || 'Z') + CAST(substr(OLD.observed_at,21,6) AS INTEGER)/1000000.0)),
    json_patch(json_object('config_version',CAST(NEW.config_version AS TEXT),'once',receipt),json_object('resets_at',reset)),0,0
  FROM (
    SELECT DISTINCT s.owner_user_id AS owner,s.ref_id AS profile,n.value->>'key' AS window_key,n.value->>'resetsAt' AS reset,
      NEW.worker_id || ':' || s.ref_id || ':' || (n.value->>'key') || ':' || coalesce(n.value->>'windowMinutes','') || ':' || coalesce(n.value->>'resetsAt','') AS receipt,
      CAST(n.value->>'usedPercent' AS REAL) AS used,
      (SELECT CAST(o.value->>'usedPercent' AS REAL) FROM json_each(OLD.snapshot,'$.windows') o
        WHERE o.value->>'key'=n.value->>'key' AND o.value->>'resetsAt' IS n.value->>'resetsAt'
          AND o.value->>'windowMinutes' IS n.value->>'windowMinutes' LIMIT 1) AS previous
    FROM workers w JOIN provider_instances i ON i.harness=CASE NEW.provider WHEN 1 THEN 'claude' WHEN 2 THEN 'codex' ELSE 'grok' END
      AND i.id=NEW.profile_id AND i.kind='native' AND i.proxy_id IS NULL
    JOIN bot_trigger_scopes s ON s.event='provider.limit' AND s.kind='profile' AND s.ref_id=i.harness || '/' || i.id
      AND (w.owner_user_id IS NULL OR w.owner_user_id=s.owner_user_id) AND (i.created_by IS NULL OR i.created_by=s.owner_user_id)
    LEFT JOIN provider_instance_workers a ON a.worker_id=w.id AND a.harness=i.harness AND a.instance_id=i.id
    CROSS JOIN json_each(NEW.snapshot,'$.windows') n
    WHERE w.id=NEW.worker_id AND w.archived_at IS NULL AND w.revoked_at IS NULL AND a.proxy_id IS NULL AND coalesce(a.enabled,i.all_workers)
  ) WHERE used>previous;
END;
