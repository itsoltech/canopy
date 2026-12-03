-- A retained counter represents one consultation/model at its first hour, frozen tier and worker.
-- Thread aggregates can also contain counters removed by a thread/turn deletion. Their contributions
-- cannot be identified, so only move the retained counters.
CREATE TEMP TABLE advisor_usage_v9 AS
WITH counters AS (
  SELECT s.owner_user_id,c.first_bucket AS bucket_start,c.provider,c.model,c.requested_service_tier,
    c.worker_key,c.worker_name,s.revision,
    CAST(coalesce(c.totals->>'inputTokens',0) AS INTEGER) AS input_tokens,
    CAST(coalesce(c.totals->>'outputTokens',0) AS INTEGER) AS output_tokens,
    CAST(coalesce(c.totals->>'cachedInputTokens',0) AS INTEGER) AS cached_input_tokens,
    CAST(coalesce(c.totals->>'cacheWriteInputTokens',0) AS INTEGER) AS cache_write_input_tokens,
    CAST(coalesce(c.totals->>'reasoningOutputTokens',0) AS INTEGER) AS reasoning_output_tokens,
    CAST(coalesce(c.totals->>'reportedCostUsd',0) AS REAL) AS reported_cost_usd,
    CAST(coalesce(c.totals->>'reports',0) AS INTEGER) AS reports,
    CAST(coalesce(c.totals->>'unknownCostReports',0) AS INTEGER) AS unknown_cost_reports,
    CAST(coalesce(c.totals->>'estimatedCostUsd',0) AS REAL) AS estimated_cost_usd,
    CAST(coalesce(c.totals->>'unknownEstimatedCostReports',0) AS INTEGER) AS unknown_estimated_cost_reports,
    CAST(coalesce(c.totals->>'effectiveCostUsd',0) AS REAL) AS effective_cost_usd,
    CAST(coalesce(c.totals->>'unknownEffectiveCostReports',0) AS INTEGER) AS unknown_effective_cost_reports,
    CAST(coalesce(c.totals->>'effectiveReportedCostReports',0) AS INTEGER) AS effective_reported_cost_reports,
    CAST(coalesce(c.totals->>'effectiveEstimatedCostReports',0) AS INTEGER) AS effective_estimated_cost_reports
  FROM usage_counters c JOIN usage_state s USING (owner_user_id)
  WHERE c.counter_id GLOB 'advisor:*'
), normalized AS (
  -- Match the accounting normalization for snapshots from before estimated cost coverage.
  SELECT *,
    reports>0 AND estimated_cost_usd=0 AND unknown_estimated_cost_reports=0 AND effective_cost_usd=0
      AND unknown_effective_cost_reports=0 AND effective_reported_cost_reports=0
      AND effective_estimated_cost_reports=0 AS legacy
  FROM counters
)
SELECT owner_user_id,bucket_start,provider,model,requested_service_tier,worker_key,max(worker_name) AS worker_name,
  sum(input_tokens) AS input_tokens,sum(output_tokens) AS output_tokens,sum(cached_input_tokens) AS cached_input_tokens,
  sum(cache_write_input_tokens) AS cache_write_input_tokens,sum(reasoning_output_tokens) AS reasoning_output_tokens,
  sum(reported_cost_usd) AS reported_cost_usd,sum(reports) AS reports,sum(unknown_cost_reports) AS unknown_cost_reports,
  sum(estimated_cost_usd) AS estimated_cost_usd,
  sum(CASE WHEN legacy THEN reports ELSE unknown_estimated_cost_reports END) AS unknown_estimated_cost_reports,
  sum(CASE WHEN legacy AND unknown_cost_reports=0 THEN reported_cost_usd ELSE effective_cost_usd END) AS effective_cost_usd,
  sum(CASE WHEN legacy AND unknown_cost_reports<>0 THEN reports ELSE unknown_effective_cost_reports END) AS unknown_effective_cost_reports,
  sum(CASE WHEN legacy AND unknown_cost_reports=0 THEN reports ELSE effective_reported_cost_reports END) AS effective_reported_cost_reports,
  sum(effective_estimated_cost_reports) AS effective_estimated_cost_reports,
  -- The peer export groups by revision. Assign one unique new revision to each replacement group.
  revision+dense_rank() OVER (PARTITION BY owner_user_id ORDER BY bucket_start,provider,model,requested_service_tier) AS revision
FROM normalized
GROUP BY owner_user_id,bucket_start,provider,model,requested_service_tier,worker_key;

-- Keep the source rows even if all reports moved. Peer exports use replacement snapshots.
UPDATE usage_buckets AS b SET
  input_tokens=b.input_tokens-a.input_tokens,
  output_tokens=b.output_tokens-a.output_tokens,
  cached_input_tokens=b.cached_input_tokens-a.cached_input_tokens,
  cache_write_input_tokens=b.cache_write_input_tokens-a.cache_write_input_tokens,
  reasoning_output_tokens=b.reasoning_output_tokens-a.reasoning_output_tokens,
  reported_cost_usd=CASE WHEN b.reports=a.reports THEN 0 ELSE max(0,b.reported_cost_usd-a.reported_cost_usd) END,
  reports=b.reports-a.reports,
  unknown_cost_reports=b.unknown_cost_reports-a.unknown_cost_reports,
  estimated_cost_usd=CASE WHEN b.reports=a.reports THEN 0 ELSE max(0,b.estimated_cost_usd-a.estimated_cost_usd) END,
  unknown_estimated_cost_reports=b.unknown_estimated_cost_reports-a.unknown_estimated_cost_reports,
  effective_cost_usd=CASE WHEN b.reports=a.reports THEN 0 ELSE max(0,b.effective_cost_usd-a.effective_cost_usd) END,
  unknown_effective_cost_reports=b.unknown_effective_cost_reports-a.unknown_effective_cost_reports,
  effective_reported_cost_reports=b.effective_reported_cost_reports-a.effective_reported_cost_reports,
  effective_estimated_cost_reports=b.effective_estimated_cost_reports-a.effective_estimated_cost_reports,
  revision=a.revision
FROM advisor_usage_v9 AS a
WHERE b.owner_user_id=a.owner_user_id AND b.bucket_start=a.bucket_start AND b.provider=a.provider AND b.model=a.model
  AND b.requested_service_tier=a.requested_service_tier AND b.worker_key=a.worker_key AND b.activity_key='thread';

INSERT INTO usage_buckets (
  owner_user_id,bucket_start,provider,model,requested_service_tier,activity_key,worker_key,worker_name,
  input_tokens,output_tokens,cached_input_tokens,cache_write_input_tokens,reasoning_output_tokens,reported_cost_usd,
  reports,unknown_cost_reports,estimated_cost_usd,unknown_estimated_cost_reports,effective_cost_usd,
  unknown_effective_cost_reports,effective_reported_cost_reports,effective_estimated_cost_reports,revision
)
SELECT owner_user_id,bucket_start,provider,model,requested_service_tier,'advisor',worker_key,worker_name,
  input_tokens,output_tokens,cached_input_tokens,cache_write_input_tokens,reasoning_output_tokens,reported_cost_usd,
  reports,unknown_cost_reports,estimated_cost_usd,unknown_estimated_cost_reports,effective_cost_usd,
  unknown_effective_cost_reports,effective_reported_cost_reports,effective_estimated_cost_reports,revision
FROM advisor_usage_v9;

UPDATE usage_state AS s SET
  revision=a.revision,
  updated_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
FROM (SELECT owner_user_id,max(revision) AS revision FROM advisor_usage_v9 GROUP BY owner_user_id) AS a
WHERE s.owner_user_id=a.owner_user_id;

DROP TABLE advisor_usage_v9;

-- Old receivers may have stored folded advisor activity at the same revision. Replay for the full breakdown.
UPDATE remote_usage_state SET cursor=0,has_more=1 WHERE cursor<>0 OR has_more<>1;
