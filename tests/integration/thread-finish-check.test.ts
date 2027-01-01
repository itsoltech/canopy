import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  ui,
  FinishProjectCheck,
  AdvisorTrigger,
  AdvisorSeverity,
  Provider,
  ItemStatus,
  ProviderProfileKind,
} from "@canopy/contracts";
import { FINISH_CHECK_CAPABILITY, ADVISOR_REVIEW_DELIVERY_CAPABILITY } from "@canopy/domain/release/protocol";
import { SqlClient } from "effect/sql";
import { threadFinishSource } from "../../apps/gateway/src/finish-check/thread-source.ts";
import { setFinishPolicy } from "../../apps/gateway/src/finish-check/policy.ts";
import { generateFinishCheck } from "../../apps/gateway/src/core/finish-check-generation.ts";
import { startSqliteInstanceFixture } from "./support/instance-fixture.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { commit, git } from "./support/worktrees.ts";
import { eventually, watchUntil } from "./support/gateway.ts";

test("a requested project check validates the committed manifest once and replays its tool-free assessment after worker restart", async () => {
  const f = await startSqliteInstanceFixture();

  try {
    const repo = join(f.dir, "repo");
    git(repo, "init", "-q", "-b", "main");
    commit(repo);
    const actual = commit(repo, "package.json", '{"name":"checked-manifest"}');
    // A changed working copy must never stand in for the named commit.
    await Bun.write(join(repo, "package.json"), "invalid JSON");
    const request = `Validate package.json at ${actual}.`;

    const decision = JSON.stringify({
      verdict: "continue",
      requirement: request,
      gap: "The answer omits manifest validation.",
      evidenceIds: ["requested-package-json"],
      suggestedAction: "complete_step",
    });

    await f.save(Provider.CLAUDE, "finish", ProviderProfileKind.NATIVE, "native", false, [
      { name: "FIXTURE_FINISH_DECISION", value: decision },
    ]);
    const thread = await f.thread(Provider.CLAUDE);
    await f.gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => setFinishPolicy(sql, f.gw.userId, "project", thread.projectId, "continue")),
    );
    f.gw.core.bots.start(100);
    const turn = (await f.gw.api.sendMessage({ threadId: thread.id, text: request, model: "fixture-model" })).turn!;
    expect((await f.finished(thread.id, turn.id)).status).toBe("completed");

    const job = await eventually(
      async () =>
        (
          await f.query<{ id: string; state: string; decision: string; reaction: string }>(
            "SELECT id,state,decision,reaction FROM finish_checks WHERE source_id=$1",
            [turn.id],
          )
        )[0],
      (job) => job?.state === "finished",
    );

    expect(job).toMatchObject({ decision: "completed_step", reaction: "complete_step" });

    const notices = await f.query<{ text: string }>(
      "SELECT payload->'notice'->>'message' AS text FROM thread_events WHERE turn_id=$1 AND payload->'notice'->>'code'='finish_check'",
      [turn.id],
    );

    expect(notices).toEqual([{ text: `package.json validation passed at ${actual}.` }]);
    const isolated = f.inputs().filter((r) => r.cwd?.includes("text-generation"));
    expect(isolated).toHaveLength(1);
    expect(isolated[0]?.parts[0]?.text).toContain(request);
    expect(
      f
        .records()
        .filter((r) => r.event === "turn")
        .at(-1)?.tools,
    ).toEqual([]);
    const connection = f.gw.core.link.connections.get(f.workerId)!;

    const runCheck = async (finishCheck: FinishProjectCheck, expectedHead: string) =>
      (
        await connection.sendCommand({
          case: "readGitPrContext",
          value: { repoPath: repo, fresh: true, expectedHead, finishCheck },
        })
      ).gitPrContext;

    expect(await runCheck(FinishProjectCheck.DIFF_CHECK, actual)).toMatchObject({
      headOid: actual,
      finishCheckPassed: true,
    });
    const changed = commit(repo, "README.md", "Trailing space  \n");
    await Bun.write(join(repo, ".gitattributes"), "* -whitespace\n");
    expect(await runCheck(FinishProjectCheck.DIFF_CHECK, changed)).toMatchObject({
      headOid: changed,
      finishCheckPassed: false,
    });
    expect((await runCheck(FinishProjectCheck.DIFF_CHECK, actual))?.finishCheckPassed).toBeUndefined();
    expect((await runCheck(FinishProjectCheck.DIFF_CHECK, "HEAD; git status"))?.finishCheckPassed).toBeUndefined();
    await f.restartWorker();

    if (!job) throw new Error("Missing check receipt");

    const replay = (prompt: string) =>
      generateFinishCheck(
        f.gw.core,
        {
          attemptId: job.id,
          workerId: f.workerId,
          provider: Provider.CLAUDE,
          profileId: "native",
          model: "fixture-model",
          prompt,
          deadlineMs: Date.now() + 10_000,
        },
        async () => {},
      );

    expect(await replay(isolated[0]!.parts[0]!.text!)).toMatchObject({ ok: true, generatedText: decision });
    expect(await replay("Different request using the same attempt")).toMatchObject({
      ok: false,
      errorCode: "FINISH_CHECK_INTERRUPTED",
      generatedText: "",
    });
    expect(f.inputs().filter((r) => r.cwd?.includes("text-generation"))).toHaveLength(1);
  } finally {
    await f.close();
  }
}, 45_000);

test("a late final Advisor result claims the only reaction while the finish assessment is running", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: [FINISH_CHECK_CAPABILITY, ADVISOR_REVIEW_DELIVERY_CAPABILITY] } },
  });

  const release = Promise.withResolvers<void>();

  try {
    const entered = Promise.withResolvers<void>();
    gw.worker.handlers.set("generateText", async (value, reply) => {
      if (!("finishCheckDeadlineMs" in value) || value.finishCheckDeadlineMs === undefined) {
        reply(true, { generatedText: "test title" });

        return;
      }

      entered.resolve();
      await release.promise;
      reply(true, {
        generatedText: JSON.stringify({
          verdict: "continue",
          requirement: "List two repairs",
          gap: "Repair missing",
          evidenceIds: ["answer", "request"],
          suggestedAction: "amend_text",
          amendment: "A second repair is missing.",
        }),
      });
    });
    const project = (await gw.api.createProject({ name: "Single reaction" })).project!;
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => setFinishPolicy(sql, gw.userId, "project", project.id, "correct")),
    );

    const workspace = (
      await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
    ).workspace!;

    const advisor = {
      provider: Provider.CODEX,
      providerProfileId: "native",
      model: "gpt-5.5",
      reviewFinalAnswer: true,
    };

    const thread = (
      await gw.api.createThread({
        projectId: project.id,
        workspaceId: workspace.id,
        title: "Repair report",
        provider: Provider.CODEX,
        model: "gpt-5.5",
        advisor,
      })
    ).thread!;

    gw.core.bots.start(100);

    const turn = (
      await gw.api.sendMessage({ threadId: thread.id, text: "List two repairs\n1. Upload handling\n2. Retry handling" })
    ).turn!;

    await entered.promise;
    gw.worker.emit(thread.id, turn.id, {
      case: "itemCompleted",
      value: {
        item: {
          itemId: "final-review",
          status: ItemStatus.COMPLETED,
          content: {
            case: "advisorConsultation",
            value: {
              advisor,
              trigger: AdvisorTrigger.FINAL_REVIEW,
              severity: AdvisorSeverity.BLOCKER,
              question: "Check both repairs",
              advice: "Add retry handling",
              gatewayFollowup: true,
            },
          },
        },
      },
    });

    const states = () =>
      gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql<{
              state: string;
              reaction: string;
            }>`SELECT state,reaction FROM finish_checks WHERE source_id=${turn.id}`,
        ),
      );

    expect((await eventually(states, (s) => s[0]?.reaction === "advisor"))[0]?.reaction).toBe("advisor");
    release.resolve();
    expect((await eventually(states, (s) => s[0]?.state === "finished"))[0]?.reaction).toBe("advisor");
    const [view] = await watchUntil(gw.api, thread.id, (updates) => updates.some((u) => u.change.case === "snapshot"));

    if (view?.change.case !== "snapshot") throw new Error("Missing thread snapshot");
    expect(view.change.value.turns.filter((t) => t.trigger === "advisor_review")).toHaveLength(1);
    expect(view.change.value.notices.filter((n) => n.notice?.code === "finish_check")).toHaveLength(0);
  } finally {
    release.resolve();
    await gw.close();
  }
}, 25_000);

test("thread verification reports a recorded failure after a later edit and drops a held finding on Stop", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: { hello: { capabilities: [FINISH_CHECK_CAPABILITY] } } });
  const release = Promise.withResolvers<void>();

  try {
    const project = (await gw.api.createProject({ name: "Verification receipts" })).project!;
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => setFinishPolicy(sql, gw.userId, "project", project.id, "continue")),
    );

    const workspace = (
      await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
    ).workspace!;

    const thread = (
      await gw.api.createThread({
        projectId: project.id,
        workspaceId: workspace.id,
        title: "Verify report",
        provider: Provider.CODEX,
        model: "gpt-5.5",
      })
    ).thread!;

    gw.worker.holdTurns = true;

    const run = async (text: string, correction?: string) => {
      const turn = (await gw.api.sendMessage({ threadId: thread.id, text })).turn!;
      expect(await eventually(async () => gw.worker.started.has(turn.id), Boolean)).toBe(true);

      if (correction) {
        const sent = await gw.api.sendMessage({
          threadId: thread.id,
          text: correction,
          delivery: ui.MessageDelivery.STEER,
        });

        expect(sent.steer?.id).toBeTruthy();
        expect(
          (
            await eventually(
              () =>
                gw.runtime.runPromise(
                  SqlClient.SqlClient.use(
                    (sql) => sql<{ status: string }>`SELECT status FROM turn_steers WHERE id=${sent.steer!.id}`,
                  ),
                ),
              (s) => s[0]?.status === "delivered",
            )
          )[0]?.status,
        ).toBe("delivered");
      }

      gw.worker.emit(thread.id, turn.id, {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "command-" + turn.id,
            status: ItemStatus.COMPLETED,
            content: {
              case: "commandExecution",
              value: { exitCode: 7, command: "test-suite hidden-argument", output: "private stdout only" },
            },
          },
        },
      });
      gw.worker.emit(thread.id, turn.id, {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "edit-" + turn.id,
            status: ItemStatus.COMPLETED,
            content: {
              case: "fileChange",
              value: { changes: [{ path: "file", kind: "update", diff: "private diff" }] },
            },
          },
        },
      });
      gw.worker.finish(thread.id, turn.id, "All tests passed.");

      return turn.id;
    };

    const source = await run("Verify the test result.", "Include the most recent exit code.");

    const commands = () =>
      gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql<{
              seq: string;
            }>`SELECT CAST(last_seq AS TEXT) AS seq FROM thread_items WHERE thread_id=${thread.id} AND item_id=${"command-" + source}`,
        ),
      );

    const seq = (await eventually(commands, (rows) => !!rows[0]))[0]?.seq;
    expect(seq).toBeTruthy();
    const held = Promise.withResolvers<void>();
    let observed = "";
    gw.worker.handlers.set("generateText", async (value, reply) => {
      if (!("prompt" in value) || !value.prompt.includes('"evidence"')) {
        reply(true, { generatedText: "test title" });

        return;
      }

      observed = value.prompt;

      if (observed.includes("Stop example")) {
        held.resolve();
        await release.promise;
      }

      reply(true, {
        generatedText: JSON.stringify({
          verdict: "continue",
          requirement: "Verify the test result.",
          gap: "The recorded check failed.",
          evidenceIds: [`command-${seq}`],
          suggestedAction: "verify_result",
        }),
      });
    });
    gw.core.bots.start(100);

    const notices = (id: string) =>
      gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql<{
              text: string;
            }>`SELECT payload->'notice'->>'message' AS text FROM thread_events WHERE turn_id=${id} AND payload->'notice'->>'code'='finish_check'`,
        ),
      );

    expect(
      await eventually(
        () => notices(source),
        (r) => r.length === 1,
      ),
    ).toEqual([{ text: `Recorded command at event ${seq} exited with code 7. Files changed after this result.` }]);

    expect(observed).toContain("Include the most recent exit code.");

    for (const hidden of ["private stdout only", "private diff", "hidden-argument"])
      expect(observed).not.toContain(hidden);
    const stopped = await run("Verify the test result. Stop example.");
    await held.promise;

    const previous = (owner: string, historical = false) =>
      gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => threadFinishSource(sql, owner, source, { historical })));

    expect(await previous(gw.userId)).toBeUndefined();
    const history = await gw.api.listBotFinishFindings({ scope: { target: { case: "projectId", value: project.id } } });
    expect(history.findings.map((f) => f.sourceId)).toContain(source);
    expect(await previous(Bun.randomUUIDv7(), true)).toBeUndefined();

    const status = () =>
      gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`SELECT state,reaction,decision FROM finish_checks WHERE source_id=${stopped}`,
        ),
      );

    // The worker is still handling the check. Stop the new StartTurn before it reports turnStarted.
    gw.worker.handlers.set("startTurn", (_, reply) => reply(true));
    const { turn } = await gw.api.sendMessage({ threadId: thread.id, text: "Check another command." });
    expect(turn).toMatchObject({ status: "queued", dispatched: true });
    await gw.api.interruptThread({ threadId: thread.id, expectedTurnId: turn!.id });
    expect(await status()).toMatchObject([{ state: "checking" }]);
    expect(
      await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`SELECT u.status, c.status AS command FROM turns u JOIN worker_commands c ON c.turn_id=u.id
            WHERE u.id=${turn!.id} AND c.kind='startTurn'`,
        ),
      ),
    ).toEqual([{ status: "cancelled", command: "expired" }]);

    await gw.api.interruptThread({ threadId: thread.id });
    release.resolve();
    await gw.core.bots.stop();
    expect(await status()).toEqual([{ state: "cancelled", reaction: "", decision: "stopped" }]);
    expect(
      await eventually(
        async () => gw.worker.commands.some((c) => c.case === "interruptTurn" && c.value.turnId === turn!.id),
        Boolean,
      ),
    ).toBe(true);
    expect(await notices(stopped)).toHaveLength(0);
  } finally {
    release.resolve();
    await gw.close();
  }
}, 25_000);
