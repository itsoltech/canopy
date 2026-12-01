import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import { Provider, ui, UsageSchema, UsageScope } from "@canopy/contracts";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { createSqliteSchema } from "../../../packages/db/src/sqlite-schema/index.ts";
import { accountFingerprint, creationEpoch } from "../src/imports/sql.ts";
import { handoffTurns } from "../src/worktrees/continuation-handoff.ts";
import { memoryFor } from "../src/memory/store.ts";
import { createRun, items, runs } from "../src/imports/store.ts";
import { libraryItems } from "../src/imports/library-store.ts";
import { listComposerDrafts } from "../src/drafts/query.ts";
import { composerDraftStore } from "../src/drafts/store.ts";
import { saveNote } from "../src/memory/mutations.ts";
import { reflectionSources, checkSources, recordSources } from "../src/memory/reflection-source.ts";
import { saveReflectionProposal } from "../src/memory/reflection-job-evidence.ts";
import { suggestionsFor } from "../src/memory/reflection-review.ts";
import { recordUsage } from "../src/usage/accounting.ts";
import { getUsageStats } from "../src/usage/query.ts";

const directory = mkdtempSync(join(tmpdir(), "canopy-sqlite-activity-"));
const path = join(directory, "gateway.sqlite");
const runtime = ManagedRuntime.make(sqliteLayer(path));
const owner = crypto.randomUUID();
const other = crypto.randomUUID();
const project = crypto.randomUUID();
const worker = crypto.randomUUID();
const count = 9007199254740993n;

beforeAll(async () => {
  using db = new Database(path, { create: true });
  createSqliteSchema(db);

  for (const id of [owner, other])
    db.query("INSERT INTO users (id,email,display_name,role) VALUES(?,?,'User','user')").run(id, id);
  db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Project','project')").run(project, owner);
  db.query("INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES(?,?,'Worker','test')").run(worker, owner);
});

afterAll(async () => {
  await runtime.dispose();
  rmSync(directory, { recursive: true, force: true });
});

test("import admission retains JSON, byte counts and owner scoping through the batch and summary reads", async () => {
  const id = crypto.randomUUID();
  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        const target = { projectId: project, workspaceId: "", cwd: "/repo", mode: "history" as const };
        yield* createRun(sql, {
          id,
          ownerId: owner,
          workerId: worker,
          mode: "history",
          alreadyImported: 0,
          items: [0, 1].map((n) => ({
            agentCli: "codex",
            rootId: "root",
            nativeId: "session-" + n,
            sourceKey: "source-" + n,
            title: "Imported",
            cwd: "/repo",
            snapshot: { size: count.toString(), modifiedMs: "0", prefixSha256: "" },
            target,
            bytes: count,
          })),
          library: [
            {
              agentCli: "codex",
              rootId: "root",
              kind: "skill",
              name: "stored",
              digest: "digest",
              sourceKey: "skill",
              value: "test",
              label: "Stored",
              action: "import",
              target: { entry: "value" },
            },
          ],
        });
        const rows = yield* items(sql, id);
        expect(rows.map((row) => [row.target.mode, row.bytes_total, row.snapshot.size])).toEqual(
          Array(2).fill(["history", String(count), String(count)]),
        );
        expect((yield* libraryItems(sql, id))[0]?.target).toEqual({ entry: "value" });
        expect(BigInt((yield* runs(sql, owner, id))[0]!.bytes_total)).toBe(count * 2n);
        expect(yield* runs(sql, other, id)).toEqual([]);
      }),
    ),
  );
});

test("usage corrections move the exact original count to its requested tier and stay idempotent", async () => {
  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const id = crypto.randomUUID();

          const identity = {
            owner,
            subject: "generation:" + id,
            counter: id,
            provider: "codex",
            model: "model",
            activity: { key: "generation" as const },
            worker: { id: worker, name: "Worker" },
          };

          const report = create(UsageSchema, { scope: UsageScope.TURN, inputTokens: count, reportedCostUsd: 0.125 });
          const now = new Date();
          yield* recordUsage(sql, identity, report, now);
          report.requestedServiceTier = "fast";
          report.reportedCostUsd = 0.25;
          yield* recordUsage(sql, identity, report, now);
          yield* recordUsage(sql, identity, report, now);
          const stats = yield* getUsageStats(sql, owner, create(ui.GetUsageStatsRequestSchema));
          expect(stats.totals?.inputTokens).toBe(count);
          expect(stats.totals?.reportedCostUsd).toBe(0.25);
          expect(stats.speeds.map((speed) => [speed.key, speed.totals?.inputTokens])).toEqual([["fast", count]]);
        }),
      ),
    ),
  );
});

test("draft pagination distinguishes adjacent microseconds and continuing retains an exact revision", async () => {
  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        const ids = [crypto.randomUUID(), crypto.randomUUID()];

        for (const [order, id] of ids.entries()) {
          const draft = create(ui.ComposerDraftSchema, { id, deviceId: "source", deviceName: "Source" });
          yield* sql`INSERT INTO composer_drafts(id,owner_user_id,device_id,target_key,payload,revision,mutation_id,sandbox_profile_selected,updated_at)
        VALUES(${id},${owner},'source',${id},${toBinary(ui.ComposerDraftSchema, draft)},${count},'saved',${order === 1},${"2026-01-01T00:00:00.00000" + (order + 1) + "Z"})`;
        }

        const request = create(ui.ListComposerDraftsRequestSchema, { deviceId: "other", pageSize: 1 });
        const first = yield* listComposerDrafts(sql, owner, request);
        expect(first.drafts[0]?.id).toBe(ids[1]);
        expect(first.nextPageToken.split("|")[0]).toBe("1767225600000002");
        expect(first.drafts[0]?.revision).toBe(count);
        request.pageToken = first.nextPageToken;
        const second = yield* listComposerDrafts(sql, owner, request);
        expect(second.drafts[0]?.id).toBe(ids[0]);

        const error = yield* Effect.flip(
          sql`UPDATE composer_drafts SET sandbox_profile_selected=false WHERE id=${ids[1]}`,
        );

        expect(String(error.reason.cause)).toContain("requires a compatible gateway");

        const claim = yield* composerDraftStore(sql, owner).continue(
          create(ui.ContinueComposerDraftRequestSchema, {
            id: ids[1],
            deviceId: "other",
            deviceName: "Other",
            expectedRevision: count,
            mutationId: "take",
          }),
        );

        expect(claim.revision).toBe(count + 1n);
      }),
    ),
  );
});

test("editing a memory note preserves aliases, advances the persisted scope clock and fences stale revisions", async () => {
  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        const scope = { kind: "project" as const, projectId: project };

        const first = yield* saveNote(
          sql,
          owner,
          scope,
          { title: "Choice", body: "First", pinned: true, aliases: ["ŁÓDŹ"] },
          {},
        );

        const getClock = () =>
          sql<{
            revision: string;
          }>`SELECT CAST(revision AS text) AS revision FROM agent_memory_scopes WHERE owner_user_id=${owner}`;

        const before = yield* getClock();

        const next = yield* saveNote(
          sql,
          owner,
          scope,
          { title: "Choice", body: "Second" },
          { id: first.id, expectedRevision: first.revision },
        );

        expect(next.aliases).toEqual(["ŁÓDŹ"]);
        expect(next.pinned).toBe(true);
        expect(next.revision).toBe(first.revision + 1);
        expect(BigInt((yield* getClock())[0]!.revision)).toBeGreaterThan(BigInt(before[0]!.revision));

        const stale = yield* Effect.flip(
          saveNote(
            sql,
            owner,
            scope,
            { title: "Choice", body: "Wrong" },
            { id: first.id, expectedRevision: first.revision },
          ),
        );

        expect(stale.name).toBe("MemoryConflict");
        const denied = yield* Effect.flip(saveNote(sql, other, scope, { title: "Private", body: "Foreign" }, {}));
        expect(denied.name).toBe("NotFound");
      }),
    ),
  );
  const page = await memoryFor(runtime).list(owner, { query: "łódź" });
  expect(page.notes.map((n) => n.body)).toEqual(["Second"]);
});

test("reflection admits owner-authored input, rechecks microseconds, and hides evidence after withdrawal", async () => {
  const thread = crypto.randomUUID();
  const turn = crypto.randomUUID();
  const now = new Date();
  const when = new Date(+now - 10 * 86_400_000).toISOString().replace("Z", "123Z");
  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO threads(id,project_id,owner_user_id,kind,root_thread_id,depth,runtime,provider,status)
      VALUES(${thread},${project},${owner},'main',${thread},0,'gateway','anthropic','idle')`;
        yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,queued_at,started_at,completed_at,first_seq,last_seq)
      VALUES(${turn},${thread},1,'completed','user',${owner},'{"humanAuthored":true,"text":"Please list the tests."}',${when},${when},${when},1,1)`;

        const settings = {
          owner_user_id: owner,
          project_ids: [project],
          interval_minutes: 60,
          provider: Provider.CLAUDE,
          profile_id: "native",
          model: "model",
          effort: "",
          revision: 1,
          last_project_id: null,
          history_start: null,
        };

        const sources = yield* reflectionSources(sql, settings, now);
        expect(sources.map((s) => [s.message_id, s.family_id, s.message, s.created_at])).toEqual([
          [turn, thread, "Please list the tests.", when],
        ]);
        expect(yield* reflectionSources(sql, { ...settings, owner_user_id: other }, now)).toEqual([]);
        expect(
          yield* checkSources(
            sql,
            settings,
            now,
            sources.map((s) => ({ ...s, created_at: when.replace("123Z", "124Z") })),
          ),
        ).toBe(false);
        yield* recordSources(sql, owner, sources, null);
        expect(yield* reflectionSources(sql, settings, now)).toEqual([]);
        expect(yield* checkSources(sql, settings, now, [...sources])).toBe(true);
        yield* saveReflectionProposal(sql, owner, project, now, {
          key: "answering_questions:list_tests",
          rule: "List the tests.",
          signal: "request",
          evidence: [...sources],
        });
        expect(yield* suggestionsFor(sql, owner)).toEqual([]);
        yield* sql`UPDATE turns SET status='cancelled',withdrawn='deleted' WHERE id=${turn}`;
        const evidence = yield* sql`SELECT 1 FROM memory_habit_evidence WHERE message_id=${turn}`;
        expect(evidence.length).toBe(0);
        expect(yield* checkSources(sql, settings, now, [...sources])).toBe(false);
      }),
    ),
  );
});

test("imported PostgreSQL provider receipts recognize an unchanged definition with and without worker overrides", async () => {
  const at = "2026-01-01T10:01:02.123456Z";
  const workerId = "00000000-0000-4000-8000-000000000001";
  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`UPDATE provider_instances SET label='quoted label',revision=9007199254740993,created_at=${at},updated_at=${at}
      WHERE harness='codex' AND id='native'`;

        const fingerprint = () => sql<{
          fingerprint: string;
          epoch: string;
        }>`SELECT ${accountFingerprint(sql)} AS fingerprint,${creationEpoch(sql)} AS epoch
      FROM provider_instances p WHERE p.harness='codex' AND p.id='native'`;

        // Receipts written by the original PG jsonb row fingerprint, including timestamp offsets and int8 revision.
        expect((yield* fingerprint())[0]).toEqual({
          fingerprint: "6866731b6004dbb5d5854c44388ec459",
          epoch: "1767261662.123456",
        });
        yield* sql`INSERT INTO workers(id,name,credential_hash) VALUES(${workerId},'Worker','test')`;
        yield* sql`INSERT INTO provider_instance_workers(harness,instance_id,worker_id,enabled,updated_at)
      VALUES('codex','native',${workerId},true,${at})`;
        expect((yield* fingerprint())[0]?.fingerprint).toBe("4bbe23756e9efda365be4c8448eba9ce");
        yield* sql`UPDATE provider_instances SET created_at='1969-12-31T23:59:59.999999Z'
          WHERE harness='codex' AND id='native'`;
        expect((yield* fingerprint())[0]?.epoch).toBe("-0.000001");
      }),
    ),
  );
});

test("removed worktree handoff applies the fork cutoff to ancestor turns with adjacent int64 sequence numbers", async () => {
  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        const parent = crypto.randomUUID();
        const child = crypto.randomUUID();
        const checkpoint = crypto.randomUUID();
        yield* sql`INSERT INTO threads(id,project_id,owner_user_id,kind,root_thread_id,depth,runtime,provider,status)
      VALUES(${parent},${project},${owner},'main',${parent},0,'gateway','anthropic','idle')`;
        yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq)
      VALUES(${checkpoint},${parent},1,'completed','user',${owner},'{"text":"inherited"}',${count},${count}),
      (${crypto.randomUUID()},${parent},2,'completed','user',${owner},'{"text":"after fork"}',${count + 1n},${count + 1n})`;
        yield* sql`INSERT INTO threads(id,project_id,owner_user_id,kind,root_thread_id,depth,runtime,provider,status,fork_source_thread_id,fork_after_turn_id)
      VALUES(${child},${project},${owner},'main',${child},0,'gateway','anthropic','idle',${parent},${checkpoint})`;
        expect((yield* handoffTurns(sql, { id: child, last_seq: 0n })).map((row) => row.prompt)).toEqual(["inherited"]);
      }),
    ),
  );
});
