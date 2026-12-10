import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createSqliteSchemaV8, SQLITE_SCHEMA_VERSION } from "../src/sqlite-schema/index.ts";
import { sqliteArchiveVersion, upgradeSqliteSchema } from "../src/sqlite-schema/upgrade.ts";

test("v8 reclassifies retained advisor usage and replays remote usage without dropping cached buckets", () => {
  using db = new Database(":memory:", { safeIntegers: true });
  createSqliteSchemaV8(db);
  const owner = randomUUID();
  const worker = randomUUID();
  const hour = "2024-01-02T03:00:00.000000Z";
  const revision = 9007199254740993n;
  const mixedTokens = 9007199254740995n;
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
  db.query("INSERT INTO usage_state(owner_user_id,computer_id,revision) VALUES(?,'local',?)").run(owner, revision);

  const counter = db.query(`INSERT INTO usage_counters(owner_user_id,subject_id,provider,model,requested_service_tier,
    counter_id,first_bucket,worker_key,worker_name,totals) VALUES(?,'subject','codex',?,'fast',?,?,?,'Worker',?)`);

  counter.run(
    owner,
    "mixed",
    "advisor:" + randomUUID(),
    hour,
    worker,
    JSON.stringify({
      inputTokens: String(mixedTokens),
      outputTokens: "3",
      cachedInputTokens: "2",
      cacheWriteInputTokens: "1",
      reasoningOutputTokens: "1",
      reports: "1",
      reportedCostUsd: 0.125,
      estimatedCostUsd: 0.25,
      effectiveCostUsd: 0.125,
      effectiveReportedCostReports: "1",
    }),
  );
  counter.run(
    owner,
    "mixed",
    randomUUID(),
    hour,
    worker,
    '{"inputTokens":"7","reports":"1","unknownCostReports":"1","unknownEstimatedCostReports":"1","unknownEffectiveCostReports":"1"}',
  );
  counter.run(
    owner,
    "advisor-only",
    "advisor:" + randomUUID(),
    hour,
    worker,
    '{"inputTokens":"13","reports":"1","unknownCostReports":"1","estimatedCostUsd":0.5,"effectiveCostUsd":0.5,"effectiveEstimatedCostReports":"1"}',
  );
  // Another four tokens in the mixed bucket have no retained counter.
  db.query(`INSERT INTO usage_buckets(owner_user_id,bucket_start,provider,model,requested_service_tier,
    activity_key,worker_key,worker_name,input_tokens,output_tokens,cached_input_tokens,cache_write_input_tokens,
    reasoning_output_tokens,reports,unknown_cost_reports,reported_cost_usd,estimated_cost_usd,effective_cost_usd,
    unknown_estimated_cost_reports,unknown_effective_cost_reports,effective_reported_cost_reports,
    effective_estimated_cost_reports,revision)
    VALUES(?,?,'codex','mixed','fast','thread',?,'Worker',?,3,2,1,1,3,2,0.125,0.25,0.125,2,2,1,0,?),
      (?,?,'codex','advisor-only','fast','thread',?,'Worker',13,0,0,0,0,1,1,0,0.5,0.5,0,0,0,1,?)`).run(
    owner,
    hour,
    worker,
    mixedTokens + 11n,
    revision - 1n,
    owner,
    hour,
    worker,
    revision,
  );
  db.query(`INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint)
    VALUES(?,'peer','Peer','certificate','fingerprint')`).run(owner);
  db.query(`INSERT INTO remote_usage_state(owner_user_id,node_id,cursor,has_more,tracking_since)
    VALUES(?,'peer',?,0,?)`).run(owner, revision, hour);
  db.query(`INSERT INTO remote_usage_buckets(owner_user_id,node_id,bucket_start,provider,model,payload,revision)
    VALUES(?,'peer',?,'codex','remote','{"computerId":"peer"}',?)`).run(owner, hour, revision);

  const counters = db.query("SELECT * FROM usage_counters ORDER BY counter_id");
  const originalCounters = counters.values();

  expect(sqliteArchiveVersion(db)).toBe(8);
  upgradeSqliteSchema(db);
  upgradeSqliteSchema(db);
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  expect(counters.values()).toEqual(originalCounters);
  expect(
    db
      .query(`SELECT model,activity_key,worker_key,requested_service_tier,input_tokens,output_tokens,cached_input_tokens,
      cache_write_input_tokens,reasoning_output_tokens,reports,unknown_cost_reports,reported_cost_usd,
      estimated_cost_usd,effective_cost_usd,unknown_estimated_cost_reports,unknown_effective_cost_reports,
      effective_reported_cost_reports,effective_estimated_cost_reports,revision
      FROM usage_activity_buckets ORDER BY model,activity_key`)
      .values(),
  ).toEqual([
    [
      "advisor-only",
      "advisor",
      worker,
      "fast",
      13n,
      0n,
      0n,
      0n,
      0n,
      1n,
      1n,
      0,
      0.5,
      0.5,
      0n,
      0n,
      0n,
      1n,
      revision + 1n,
    ],
    ["advisor-only", "thread", worker, "fast", 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0, 0, 0, 0n, 0n, 0n, 0n, revision + 1n],
    [
      "mixed",
      "advisor",
      worker,
      "fast",
      mixedTokens,
      3n,
      2n,
      1n,
      1n,
      1n,
      0n,
      0.125,
      0.25,
      0.125,
      0n,
      0n,
      1n,
      0n,
      revision + 2n,
    ],
    ["mixed", "thread", worker, "fast", 11n, 0n, 0n, 0n, 0n, 2n, 2n, 0, 0, 0, 2n, 2n, 0n, 0n, revision + 2n],
  ]);
  expect(db.query("SELECT revision FROM usage_state").values()).toEqual([[revision + 2n]]);
  expect(db.query("SELECT cursor,has_more,tracking_since FROM remote_usage_state").values()).toEqual([[0n, 1n, hour]]);
  expect(db.query("SELECT payload,revision FROM remote_usage_buckets").values()).toEqual([
    ['{"computerId":"peer"}', revision],
  ]);
});
