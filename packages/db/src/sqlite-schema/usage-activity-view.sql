CREATE VIEW usage_activity_buckets AS
SELECT b.owner_user_id,
    b.bucket_start,
    b.provider,
    b.model,
    b.requested_service_tier,
    b.input_tokens,
    b.output_tokens,
    b.cached_input_tokens,
    b.cache_write_input_tokens,
    b.reasoning_output_tokens,
    b.reported_cost_usd,
    b.reports,
    b.unknown_cost_reports,
    b.revision,
    b.estimated_cost_usd,
    b.unknown_estimated_cost_reports,
    b.effective_cost_usd,
    b.unknown_effective_cost_reports,
    b.effective_reported_cost_reports,
    b.effective_estimated_cost_reports,
    b.activity_key,
    b.bot_name,
    b.worker_key,
    b.worker_name,
    substr(COALESCE(NULLIF(bot.configuration ->> 'name', ''), b.bot_name), 1, 80) AS activity_bot_name,
    substr(COALESCE(NULLIF(w.name, ''), b.worker_name), 1, 200) AS usage_worker_name
   FROM usage_buckets b
     LEFT JOIN bots bot ON bot.owner_user_id = b.owner_user_id AND bot.id =
        CASE
            WHEN b.activity_key GLOB 'bot:*' THEN substr(b.activity_key, 5)
            ELSE NULL
        END
     LEFT JOIN workers w ON w.id = NULLIF(b.worker_key, '') AND (w.owner_user_id = b.owner_user_id OR w.owner_user_id IS NULL);
