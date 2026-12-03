/**
 * Harness goals and provider background work through the gateway (docs/goals.md, docs/execution.md):
 * UI API -> core -> worker commands (SetGoal, StartTurn with /goal, StopTask) -> scripted worker ->
 * goal_state and background_task events -> ingest -> UI (Thread, snapshot, live updates).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SqlClient } from "effect/sql";
import type { Client } from "@connectrpc/connect";
import {
  BackgroundTaskKind,
  GoalDirective,
  ItemDeltaField,
  ItemStatus,
  PermissionMode,
  Provider,
  TurnOrigin,
  TurnOutcome,
  ui,
  type SetGoal,
} from "@canopy/contracts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, failure, watchUntil, type ScriptedWorker, type ScriptedTestGateway } from "./support/gateway.ts";

let gw: ScriptedTestGateway;
let api: Client<typeof ui.GatewayService>;

describe("harness goals and background work (gateway)", () => {
  let projectId = "";
  let codexWorkspace = "";
  let claudeWorkspace = "";
  let claudeWorker: ScriptedWorker;

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({
      worker: { claude: true, hello: { capabilities: ["thread_provider_switch_v1"] } },
    });
    api = gw.api;
    const studio = await gw.addWorker("studio", ["/studio"]);
    claudeWorker = await gw.connect(studio.workerId, studio.credential, undefined, { claude: true });
    projectId = (await api.createProject({ name: "Goals" })).project!.id;
    codexWorkspace = (await api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/a" })).workspace!
      .id;
    claudeWorkspace = (await api.createWorkspace({ projectId, workerId: studio.workerId, rootPath: "/studio/b" }))
      .workspace!.id;
    // Both workers have applied their configuration before threads are checked against it.
    await eventually(
      () => api.getOverview({}),
      (o) => o.workers.every((w) => w.appliedVersion === 2n),
    );
  }, 60_000);

  afterAll(async () => {
    await gw?.close();
  });

  const newThread = async (provider: Provider) => {
    const thread = (
      await api.createThread({
        projectId,
        workspaceId: provider === Provider.CLAUDE ? claudeWorkspace : codexWorkspace,
        title: "g",
        provider,
        permissionMode: PermissionMode.ASK,
      })
    ).thread!;

    await eventually(
      () => api.getThread({ threadId: thread.id }),
      (r) => r.thread?.status === "idle",
    );

    return thread.id;
  };

  const goalOf = async (threadId: string) => {
    const updates = await watchUntil(api, threadId, (u) => u.some((x) => x.change.case === "snapshot"));
    const snapshot = updates.find((u) => u.change.case === "snapshot")!.change.value as ui.ThreadSnapshot;

    return { goal: snapshot.goal, turns: snapshot.turns, items: snapshot.items };
  };

  const commandsOf = (worker: ScriptedWorker, kind: string) =>
    worker.commands.filter((c) => c.case === kind).map((c) => c.value);

  const goalCommands = (worker: ScriptedWorker) =>
    worker.commands.flatMap((c) => (c.case === "setGoal" ? [c.value as SetGoal] : []));

  test("Codex: set, harness continuation turns, pause, resume, clear — status, usage and turns tracked", async () => {
    const threadId = await newThread(Provider.CODEX);
    const worker = gw.worker;
    const set = await api.setGoal({ threadId, action: "set", objective: "Ship the release", tokenBudget: 50_000n });
    expect(set.goal).toMatchObject({
      objective: "Ship the release",
      status: "active",
      createdBy: "user",
      tokenBudget: 50_000n,
    });

    const command = await eventually(
      async () => goalCommands(worker).at(-1),
      (c) => c !== undefined,
    );

    expect(command).toMatchObject({
      threadId,
      directive: GoalDirective.RUN,
      objective: "Ship the release",
      nativeTokenBudget: 50_000n,
      thread: { threadId },
    });

    const turnId = Bun.randomUUIDv7();

    const live = await watchUntil(
      api,
      threadId,
      (updates) => updates.some((u) => u.change.case === "goal" && u.change.value.tokensUsed === 1200n),
      (update) => {
        if (update.change.case !== "snapshot") return;

        // Codex confirms, then continues the thread by itself.
        worker.emit(threadId, "", {
          case: "goalState",
          value: { nativeStatus: "active", objective: "Ship the release", tokenBudget: 50_000n },
        });
        worker.emit(threadId, turnId, {
          case: "turnStarted",
          value: { providerTurnRef: "c1", origin: TurnOrigin.PROVIDER },
        });
        worker.emit(threadId, turnId, {
          case: "goalState",
          value: { nativeStatus: "active", objective: "Ship the release", tokensUsed: 1200n, timeUsedSeconds: 3n },
        });
        worker.emit(threadId, turnId, {
          case: "turnFinished",
          value: { outcome: TurnOutcome.COMPLETED, providerTurnRef: "c1" },
        });
      },
    );

    expect(live.some((u) => u.change.case === "goal")).toBe(true);
    let state = await goalOf(threadId);
    expect(state.goal).toMatchObject({
      status: "active",
      tokensUsed: 1200n,
      timeUsedSeconds: 3n,
      iterations: 1,
      nativeStatus: "active",
    });
    expect(state.turns.find((t) => t.id === turnId)).toMatchObject({ trigger: "provider", goalId: set.goal!.id });
    expect((await api.getThread({ threadId })).thread?.goalStatus).toBe("active");

    // Pause: recorded at once, a late "active" progress report does not undo it.
    expect((await api.setGoal({ threadId, action: "pause" })).goal?.status).toBe("paused");
    await eventually(
      async () => goalCommands(worker).at(-1)?.directive,
      (d) => d === GoalDirective.PAUSE,
    );
    worker.emit(threadId, "", {
      case: "goalState",
      value: { nativeStatus: "active", objective: "Ship the release", tokensUsed: 1300n },
    });
    worker.emit(threadId, "", {
      case: "goalState",
      value: { nativeStatus: "paused", objective: "Ship the release", tokensUsed: 1300n },
    });
    state = await eventually(
      () => goalOf(threadId),
      (s) => s.goal?.nativeStatus === "paused",
    );
    expect(state.goal?.status).toBe("paused");

    expect((await api.setGoal({ threadId, action: "resume" })).goal?.status).toBe("active");

    const resume = await eventually(
      async () => goalCommands(worker).at(-1),
      (c) => c?.directive === GoalDirective.RUN && c.objective === "",
    );

    expect(resume?.objective).toBe("");
    expect((await api.setGoal({ threadId, action: "clear" })).goal?.status).toBe("cancelled");
    await eventually(
      async () => goalCommands(worker).at(-1)?.directive,
      (d) => d === GoalDirective.CLEAR,
    );
    worker.emit(threadId, "", { case: "goalState", value: { cleared: true } });
    state = await eventually(
      () => goalOf(threadId),
      (s) => s.goal?.nativeStatus === "cleared",
    );
    expect(state.goal).toMatchObject({ status: "cancelled" });
    expect(state.goal?.finishedAt).toBeDefined();
    expect((await api.getThread({ threadId })).thread?.goalStatus).toBe("");
    expect(await failure(api.setGoal({ threadId, action: "pause" }))).toContain("no active goal");
  }, 30_000);

  test("Codex: a goal the harness reports as complete is achieved; a goal the model set itself is tracked", async () => {
    const threadId = await newThread(Provider.CODEX);
    await api.setGoal({ threadId, action: "set", objective: "Write docs" });
    gw.worker.emit(threadId, "", {
      case: "goalState",
      value: { nativeStatus: "complete", objective: "Write docs", tokensUsed: 900n },
    });

    let state = await eventually(
      () => goalOf(threadId),
      (s) => s.goal?.status === "achieved",
    );

    expect(state.goal).toMatchObject({ status: "achieved", createdBy: "user" });
    // The model sets a new goal on its own (Codex create_goal).
    gw.worker.emit(threadId, "", {
      case: "goalState",
      value: { nativeStatus: "active", objective: "Fix the flaky test" },
    });
    state = await eventually(
      () => goalOf(threadId),
      (s) => s.goal?.objective === "Fix the flaky test",
    );
    expect(state.goal).toMatchObject({ status: "active", createdBy: "provider" });
  }, 30_000);

  test("Claude: /goal turns; pause interrupts the goal turn and clears; the evaluator's verdict achieves it", async () => {
    const threadId = await newThread(Provider.CLAUDE);
    const turns: { turnId: string; text: string }[] = [];
    claudeWorker.handlers.set("startTurn", (value, reply) => {
      const start = value as { turnId: string; input?: { text: string } };
      turns.push({ turnId: start.turnId, text: start.input?.text ?? "" });
      reply(true);
      claudeWorker.emit(threadId, start.turnId, { case: "turnStarted", value: { origin: TurnOrigin.COMMAND } });
    });
    claudeWorker.handlers.set("interruptTurn", (value, reply) => {
      reply(true);
      const { turnId } = value as { turnId: string };
      claudeWorker.emit(threadId, turnId, {
        case: "turnFinished",
        value: { outcome: TurnOutcome.INTERRUPTED, reason: "interrupted" },
      });
    });
    const set = await api.setGoal({ threadId, action: "set", objective: "All tests pass" });
    expect(await failure(api.setGoal({ threadId, action: "set", objective: "x", tokenBudget: 10n }))).toContain(
      "no token budget",
    );

    const first = await eventually(
      async () => turns[0],
      (t) => t !== undefined,
    );

    expect(first?.text).toBe("/goal All tests pass");
    claudeWorker.emit(threadId, first!.turnId, {
      case: "goalState",
      value: { nativeStatus: "active", objective: "All tests pass" },
    });
    claudeWorker.emit(threadId, first!.turnId, {
      case: "goalState",
      value: { nativeStatus: "active", objective: "All tests pass", iterations: 1, lastReason: "2 tests fail" },
    });

    let state = await eventually(
      () => goalOf(threadId),
      (s) => s.goal?.iterations === 1,
    );

    expect(state.goal).toMatchObject({ status: "active", lastReason: "2 tests fail" });
    expect(state.turns.find((t) => t.id === first!.turnId)).toMatchObject({
      trigger: "goal",
      goalId: set.goal!.id,
      inputText: "/goal All tests pass",
    });

    // Pause: the running goal turn is interrupted, then /goal clear runs; the clear keeps the goal paused.
    expect((await api.setGoal({ threadId, action: "pause" })).goal?.status).toBe("paused");

    const clear = await eventually(
      async () => turns[1],
      (t) => t !== undefined,
    );

    expect(clear?.text).toBe("/goal clear");
    expect(commandsOf(claudeWorker, "interruptTurn").length).toBeGreaterThanOrEqual(1);
    claudeWorker.emit(threadId, clear!.turnId, {
      case: "goalState",
      value: { nativeStatus: "cleared", cleared: true, objective: "All tests pass" },
    });
    claudeWorker.emit(threadId, clear!.turnId, { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    state = await eventually(
      () => goalOf(threadId),
      (s) => s.goal?.nativeStatus === "cleared",
    );
    expect(state.goal?.status).toBe("paused");

    // Resume sets the goal again; the evaluator's verdict completes it.
    await api.setGoal({ threadId, action: "resume" });

    const again = await eventually(
      async () => turns[2],
      (t) => t !== undefined,
    );

    expect(again?.text).toBe("/goal All tests pass");
    claudeWorker.emit(threadId, again!.turnId, {
      case: "goalState",
      value: { nativeStatus: "met", objective: "All tests pass", iterations: 2, lastReason: "bun test: 0 fail" },
    });
    claudeWorker.emit(threadId, again!.turnId, { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    state = await eventually(
      () => goalOf(threadId),
      (s) => s.goal?.status === "achieved",
    );
    expect(state.goal).toMatchObject({ status: "achieved", iterations: 2, lastReason: "bun test: 0 fail" });
  }, 30_000);

  async function goalWithTokens(threadId: string, tokens: bigint) {
    const { goal } = await eventually(
      () => goalOf(threadId),
      (result) => result.goal?.tokensUsed === tokens,
    );

    expect(goal?.tokensUsed).toBe(tokens);

    return goal!;
  }

  const bindingOf = async (threadId: string) => (await api.getThread({ threadId })).thread!;

  const select = (from: ui.Thread, provider: Provider, text: string) =>
    api.switchThreadProvider({
      expectedProvider: from.provider,
      expectedProviderProfileId: from.providerProfileId,
      expectedProviderThreadId: from.providerThreadId,
      expectedProviderBindingId: from.providerBindingId,
      message: { threadId: from.id, text, clientRequestId: crypto.randomUUID() },
      provider,
      providerProfileId: "native",
    });

  const origin = (thread: ui.Thread) => ({
    providerThreadId: thread.providerThreadId,
    providerBindingId: thread.providerBindingId,
  });

  function prepareVisits(source: ui.Thread, objective: string) {
    const acknowledgments = new Map<string, bigint>();
    gw.worker.handlers.set("prepareThreadProvider", (command, reply) => {
      if (command.$typeName !== "canopy.worker.v1.PrepareThreadProvider") throw new Error("Expected prepare");
      const target = command.target!;
      const claude = target.provider === Provider.CLAUDE;
      let sourceJournalSeq = acknowledgments.get(command.operationId);

      if (sourceJournalSeq === undefined) {
        sourceJournalSeq = claude
          ? gw.worker.emit(source.id, "", {
              case: "goalState",
              value: {
                ...origin(source),
                nativeStatus: "paused",
                objective,
              },
            }).journalSeq
          : 0n;
        acknowledgments.set(command.operationId, sourceJournalSeq);
      }

      reply(true, {
        preparedThreadProvider: {
          providerThreadId: claude ? `claude-${source.id}` : source.providerThreadId,
          resumed: !claude,
          sourceJournalSeq,
        },
      });
    });
  }

  const starts = (threadId: string) =>
    gw.worker.commands.flatMap((c) =>
      c.case === "startTurn" && (c.value.profiledThread?.thread ?? c.value.thread)?.threadId === threadId
        ? [c.value]
        : [],
    );

  test("a goal changes evaluator only after the target accepts history; historical verdicts add only unseen usage", async () => {
    const threadId = await newThread(Provider.CODEX);
    const source = await bindingOf(threadId);
    const objective = "Verify the copper ledger.";
    const receipt = "The receipt is number 719.";
    const set = await api.setGoal({ threadId, action: "set", objective });
    const receiptRequest = { text: receipt, clientRequestId: "Goal-Receipt" };
    const sourceTurn = (await api.sendMessage({ ...receiptRequest, threadId: threadId.toUpperCase() })).turn!;
    expect((await api.sendMessage({ ...receiptRequest, threadId })).turn?.id).toBe(sourceTurn.id);
    expect(
      await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`SELECT client_request_id FROM thread_message_receipts WHERE thread_id=${threadId}`,
        ),
      ),
    ).toEqual([{ client_request_id: "Goal-Receipt" }]);
    gw.worker.emit(threadId, sourceTurn.id, {
      case: "goalState",
      value: { ...origin(source), objective, nativeStatus: "active", tokensUsed: 120n, timeUsedSeconds: 2n },
    });
    expect((await goalWithTokens(threadId, 120n))?.id).toBe(set.goal!.id);
    prepareVisits(source, objective);
    gw.worker.handlers.set("startTurn", (command, reply) => {
      if (command.$typeName !== "canopy.worker.v1.StartTurn") throw new Error("Expected start");
      reply(false, { errorCode: "HARNESS_ERROR", errorMessage: "Target login expired" });
    });

    try {
      const switched = await select(source, Provider.CLAUDE, "Check the receipt.");

      const failed = await eventually(
        () => goalOf(threadId),
        (s) => s.turns.some((t) => t.id === switched.turn?.id && t.status === "failed"),
      );

      expect(failed.turns.find((t) => t.id === switched.turn?.id)).toMatchObject({ errorCode: "HARNESS_ERROR" });
      expect(failed.goal).toMatchObject({ id: set.goal!.id, status: "active", objective, nativeStatus: "" });
      expect(starts(threadId).map((c) => c.input?.text)).toEqual([receipt, "Check the receipt."]);
      const claude = await bindingOf(threadId);

      // Replayed source journal records with new transport IDs still share one cumulative counter.
      for (const turn of [sourceTurn.id, ""])
        gw.worker.emit(threadId, turn, {
          case: "goalState",
          value: { ...origin(source), objective, nativeStatus: "complete", tokensUsed: 140n, timeUsedSeconds: 3n },
        });
      expect(await goalWithTokens(threadId, 140n)).toMatchObject({
        tokensUsed: 140n,
        timeUsedSeconds: 3n,
        status: "active",
        nativeStatus: "",
      });

      gw.worker.handlers.delete("startTurn");
      gw.worker.holdTurns = true;

      const admitted = (
        await api.sendMessage({ threadId, text: "The account is ready.", clientRequestId: "goal-retry" })
      ).turn!;

      const admission = await eventually(async () => starts(threadId).find((c) => c.turnId === admitted.id), Boolean);
      expect(admission?.priorContext).toContain(receipt);
      expect(starts(threadId).filter((c) => c.input?.text?.startsWith("/goal"))).toHaveLength(0);
      gw.worker.finish(threadId, admitted.id);

      const failedEvaluator = await eventually(
        async () => starts(threadId).find((c) => c.input?.text === `/goal ${objective}`),
        Boolean,
      );

      const evaluatorError = "Claude evaluator unavailable";
      gw.worker.emit(threadId, failedEvaluator!.turnId, {
        case: "turnFinished",
        value: { outcome: TurnOutcome.FAILED, reason: evaluatorError },
      });

      const blocked = await eventually(
        () => goalOf(threadId),
        (s) => s.goal?.status === "blocked",
      );

      expect(blocked.goal).toMatchObject({ id: set.goal!.id, objective, error: evaluatorError });
      await api.setGoal({ threadId, action: "resume" });

      const evaluator = await eventually(
        async () =>
          starts(threadId).find((c) => c.input?.text === `/goal ${objective}` && c.turnId !== failedEvaluator?.turnId),
        Boolean,
      );

      expect(evaluator?.input?.text).toBe(`/goal ${objective}`);
      gw.worker.emit(threadId, evaluator!.turnId, {
        case: "goalState",
        value: { ...origin(claude), objective, nativeStatus: "active", iterations: 2 },
      });
      gw.worker.finish(threadId, evaluator!.turnId);
      expect(
        (
          await eventually(
            () => goalOf(threadId),
            (s) => s.goal?.iterations === 2,
          )
        ).goal,
      ).toMatchObject({
        id: set.goal!.id,
        status: "active",
        iterations: 2,
        tokensUsed: 140n,
      });
      gw.worker.holdTurns = false;
      const back = await select(claude, Provider.CODEX, "Finish the audit.");

      const reset = await eventually(
        async () => goalCommands(gw.worker).find((c) => c.goalId === set.goal!.id && c.resetForProviderSwitch),
        Boolean,
      );

      expect(reset).toMatchObject({
        directive: GoalDirective.RUN,
        objective,
        thread: { providerThreadId: source.providerThreadId, providerBindingId: back.turn!.id },
      });
      await Promise.all([gw.core.pump(threadId), gw.core.pump(threadId)]);
      expect(goalCommands(gw.worker).filter((c) => c.goalId === set.goal!.id && c.resetForProviderSwitch)).toHaveLength(
        1,
      );
      const codex = await bindingOf(threadId);
      gw.worker.emit(threadId, evaluator!.turnId, {
        case: "goalState",
        value: { ...origin(claude), objective, nativeStatus: "met", iterations: 3 },
      });
      gw.worker.emit(threadId, "", {
        case: "goalState",
        value: { ...origin(source), objective, nativeStatus: "complete", tokensUsed: 148n },
      });
      gw.worker.emit(threadId, "", {
        case: "goalState",
        value: { ...origin(codex), objective, nativeStatus: "active", tokensUsed: 20n, timeUsedSeconds: 1n },
      });
      expect(await goalWithTokens(threadId, 168n)).toMatchObject({
        id: set.goal!.id,
        status: "active",
        iterations: 3,
        tokensUsed: 168n,
        timeUsedSeconds: 4n,
      });
    } finally {
      gw.worker.holdTurns = false;
      gw.worker.handlers.delete("startTurn");
      gw.worker.handlers.delete("prepareThreadProvider");
    }
  }, 30_000);

  test("a budgeted goal stays paused on Claude and resumes with the remaining tokens on the returning Codex binding", async () => {
    const threadId = await newThread(Provider.CODEX);
    const source = await bindingOf(threadId);
    const objective = "Finish within eight hundred tokens.";
    const set = await api.setGoal({ threadId, action: "set", objective, tokenBudget: 800n });
    gw.worker.emit(threadId, "", {
      case: "goalState",
      value: { ...origin(source), objective, nativeStatus: "active", tokensUsed: 210n, tokenBudget: 800n },
    });
    expect((await goalWithTokens(threadId, 210n))?.status).toBe("active");
    prepareVisits(source, objective);

    try {
      const away = await select(source, Provider.CLAUDE, "Inspect the saved work.");
      expect(
        (
          await eventually(
            () => goalOf(threadId),
            (s) => s.turns.some((t) => t.id === away.turn?.id && t.status === "completed"),
          )
        ).goal,
      ).toMatchObject({
        id: set.goal!.id,
        objective,
        status: "paused",
        tokenBudget: 800n,
        tokensUsed: 210n,
        lastReason: expect.stringContaining("token budget"),
      });
      expect(await failure(api.setGoal({ threadId, action: "resume" }))).toContain("no token budget");
      const back = await select(await bindingOf(threadId), Provider.CODEX, "Use the saved report.");

      const returned = await eventually(
        () => goalOf(threadId),
        (s) => s.turns.some((t) => t.id === back.turn?.id && t.status === "completed"),
      );

      expect(returned.goal?.status).toBe("paused");
      expect(starts(threadId).map((c) => c.input?.text)).toEqual(["Inspect the saved work.", "Use the saved report."]);
      expect(goalCommands(gw.worker).filter((c) => c.goalId === set.goal!.id)).toHaveLength(1);

      gw.worker.emit(threadId, "", {
        case: "goalState",
        value: { ...origin(source), objective, nativeStatus: "complete", tokensUsed: 230n },
      });
      expect((await goalWithTokens(threadId, 230n))?.status).toBe("paused");
      await api.setGoal({ threadId, action: "resume" });

      const reset = await eventually(
        async () => goalCommands(gw.worker).find((c) => c.goalId === set.goal!.id && c.resetForProviderSwitch),
        Boolean,
      );

      expect(reset).toMatchObject({
        directive: GoalDirective.RUN,
        objective,
        nativeTokenBudget: 570n,
        thread: { providerBindingId: back.turn!.id },
      });
      const codex = await bindingOf(threadId);
      gw.worker.emit(threadId, "", {
        case: "goalState",
        value: { ...origin(codex), objective, nativeStatus: "active", tokensUsed: 10n, tokenBudget: 570n },
      });

      for (let replay = 0; replay < 2; replay++)
        gw.worker.emit(threadId, "", {
          case: "goalState",
          value: { ...origin(source), objective, nativeStatus: "paused", tokensUsed: 280n },
        });

      const corrected = await eventually(
        async () =>
          goalCommands(gw.worker).filter(
            (c) => c.goalId === set.goal!.id && c.directive === GoalDirective.ADJUST_BUDGET,
          ),
        (cs) => cs.length > 0,
      );

      expect(corrected).toHaveLength(1);
      expect(corrected[0]).toMatchObject({
        nativeTokenBudget: 520n,
        objective,
        thread: { providerBindingId: back.turn!.id },
      });
      gw.worker.handlers.set("setGoal", (command, reply) => {
        if (command.$typeName !== "canopy.worker.v1.SetGoal") throw new Error("Expected goal");

        if (command.directive === GoalDirective.ADJUST_BUDGET)
          reply(false, { errorCode: "HARNESS_ERROR", errorMessage: "Cannot adjust a detached evaluator" });
        else reply(true);
      });
      gw.worker.emit(threadId, "", {
        case: "goalState",
        value: { ...origin(source), objective, nativeStatus: "complete", tokensUsed: 281n },
      });

      const stopped = await eventually(
        async () =>
          goalCommands(gw.worker)
            .filter((c) => c.goalId === set.goal!.id)
            .at(-1),
        (c) => c?.directive === GoalDirective.PAUSE,
      );

      expect(stopped?.directive).toBe(GoalDirective.PAUSE);
      expect((await goalOf(threadId)).goal).toMatchObject({
        status: "paused",
        lastReason: expect.stringContaining("token budget"),
      });
      gw.worker.emit(threadId, "", {
        case: "goalState",
        value: { ...origin(codex), objective, nativeStatus: "paused", tokensUsed: 10n },
      });
      await api.setGoal({ threadId, action: "resume" });

      const resume = await eventually(
        async () =>
          goalCommands(gw.worker)
            .filter((c) => c.goalId === set.goal!.id)
            .at(-1),
        (c) => c?.directive === GoalDirective.RUN && c.nativeTokenBudget === 519n,
      );

      expect(resume).toMatchObject({ directive: GoalDirective.RUN, nativeTokenBudget: 519n, objective: "" });
      gw.worker.emit(threadId, "", {
        case: "goalState",
        value: { ...origin(codex), objective, nativeStatus: "budgetLimited", tokensUsed: 519n, tokenBudget: 519n },
      });
      expect(
        (
          await eventually(
            () => goalOf(threadId),
            (s) => s.goal?.status === "budget_limited",
          )
        ).goal,
      ).toMatchObject({
        id: set.goal!.id,
        tokenBudget: 800n,
        tokensUsed: 800n,
        status: "budget_limited",
      });
      expect(await failure(api.setGoal({ threadId, action: "resume" }))).toContain("used its token budget");
    } finally {
      gw.worker.handlers.delete("setGoal");
      gw.worker.handlers.delete("prepareThreadProvider");
    }
  }, 30_000);

  test("expiry of an unconfirmed evaluator pauses native work and permits a deliberate retry on the same binding", async () => {
    const worker = gw.worker;

    const made = (
      await api.createThread({
        projectId,
        workspaceId: codexWorkspace,
        title: "Goal recovery",
        provider: Provider.CLAUDE,
      })
    ).thread!;

    const source = await eventually(
      () => bindingOf(made.id),
      (t) => Boolean(t.providerThreadId),
    );

    expect(source.providerThreadId).toBeTruthy();
    const objective = "Check the green record.";
    const set = await api.setGoal({ threadId: source.id, action: "set", objective });
    const targetId = Bun.randomUUIDv7();
    worker.handlers.set("prepareThreadProvider", (_command, reply) =>
      reply(true, { preparedThreadProvider: { providerThreadId: targetId } }),
    );
    const pending = Promise.withResolvers<{ id: string; ack: () => void }>();
    worker.handlers.set("setGoal", (command, reply, id) => {
      if (command.$typeName === "canopy.worker.v1.SetGoal" && command.resetForProviderSwitch && id)
        pending.resolve({ id, ack: () => reply(true) });
      else reply(true);
    });

    try {
      const switched = await select(source, Provider.CODEX, "Read the previous check.");
      const held = await pending.promise;
      const target = await bindingOf(source.id);
      worker.emit(source.id, "", {
        case: "goalState",
        value: { ...origin(target), objective, nativeStatus: "active", tokensUsed: 15n },
      });
      expect((await goalWithTokens(source.id, 15n))?.status).toBe("active");
      await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`UPDATE worker_commands SET expires_at=${new Date(0)}
        WHERE id=${held.id}`,
        ),
      );
      await gw.core.pump(source.id);
      expect((await goalOf(source.id)).goal).toMatchObject({
        id: set.goal!.id,
        objective,
        status: "blocked",
        error: expect.stringContaining("confirm"),
      });
      held.ack();

      const paused = await eventually(
        async () => goalCommands(worker).find((c) => c.goalId === set.goal!.id && c.directive === GoalDirective.PAUSE),
        Boolean,
      );

      expect(paused?.thread?.providerBindingId).toBe(switched.turn!.id);
      worker.emit(source.id, "", {
        case: "goalState",
        value: { ...origin(target), objective, nativeStatus: "paused", tokensUsed: 18n },
      });
      expect(await goalWithTokens(source.id, 18n)).toMatchObject({ status: "blocked", tokensUsed: 18n });
      worker.handlers.delete("setGoal");
      await api.setGoal({ threadId: source.id, action: "resume" });

      const installations = await eventually(
        async () => goalCommands(worker).filter((c) => c.goalId === set.goal!.id && c.resetForProviderSwitch),
        (cs) => cs.length === 2,
      );

      expect(installations).toHaveLength(2);
      expect(installations[1]).toMatchObject({ objective, thread: { providerThreadId: targetId } });
    } finally {
      worker.handlers.delete("setGoal");
      worker.handlers.delete("prepareThreadProvider");
    }
  }, 30_000);

  test("background process: outlives its turn, streams output, no phantom turns, stopped from the UI", async () => {
    const threadId = await newThread(Provider.CODEX);
    const worker = gw.worker;
    let turnId = "";
    worker.handlers.set("startTurn", (value, reply) => {
      turnId = (value as { turnId: string }).turnId;
      reply(true);
      worker.emit(threadId, turnId, { case: "turnStarted", value: { origin: TurnOrigin.COMMAND } });
      worker.emit(threadId, turnId, {
        case: "itemStarted",
        value: {
          item: {
            itemId: "exec-1",
            status: ItemStatus.IN_PROGRESS,
            content: { case: "commandExecution", value: { command: "npm run dev" } },
          },
        },
      });
      worker.emit(threadId, turnId, {
        case: "itemStarted",
        value: {
          item: {
            itemId: "bg:exec-1",
            status: ItemStatus.IN_PROGRESS,
            content: {
              case: "backgroundTask",
              value: {
                taskId: "4242",
                processId: "4242",
                kind: BackgroundTaskKind.PROCESS,
                command: "npm run dev",
                startedInTurnId: turnId,
                sourceItemId: "exec-1",
                output: "ready\n",
              },
            },
          },
        },
      });
      worker.emit(threadId, turnId, { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    });
    await api.sendMessage({ threadId, text: "start the dev server", clientRequestId: "bg-1" });
    await eventually(
      () => api.getThread({ threadId }),
      (r) => r.thread?.backgroundTasks === 1 && r.thread.status === "idle",
    );
    worker.handlers.delete("startTurn");

    // After the turn: output outside any turn, and an event naming a turn the thread never had.
    worker.emit(threadId, "", {
      case: "itemDelta",
      value: { itemId: "bg:exec-1", field: ItemDeltaField.OUTPUT, chunk: "GET / 200\n" },
    });
    worker.emit(threadId, Bun.randomUUIDv7(), {
      case: "itemDelta",
      value: { itemId: "bg:exec-1", field: ItemDeltaField.OUTPUT, chunk: "GET /a 200\n" },
    });

    let state = await eventually(
      () => goalOf(threadId),
      (s) =>
        s.items.some(
          (i) => i.item?.content.case === "backgroundTask" && i.item.content.value.output.includes("GET /a"),
        ),
    );

    expect(state.turns.map((t) => t.id)).toEqual([turnId]);
    const item = state.items.find((i) => i.item?.itemId === "bg:exec-1");
    expect(item?.turnId).toBe(turnId);
    expect(item?.item?.content.case === "backgroundTask" && item.item.content.value.output).toBe(
      "ready\nGET / 200\nGET /a 200\n",
    );

    worker.handlers.set("stopTask", (value, reply) => {
      reply(true);
      const { taskId } = value as { taskId: string };
      worker.emit(threadId, "", {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "bg:exec-1",
            status: ItemStatus.INTERRUPTED,
            content: {
              case: "backgroundTask",
              value: {
                taskId,
                kind: BackgroundTaskKind.PROCESS,
                command: "npm run dev",
                stopReason: "stopped_by_user",
              },
            },
          },
        },
      });
    });
    await api.stopBackgroundTask({ threadId, itemId: "bg:exec-1" });
    expect(commandsOf(worker, "stopTask").at(-1)).toMatchObject({ threadId, taskId: "4242" });
    await eventually(
      () => api.getThread({ threadId }),
      (r) => r.thread?.backgroundTasks === 0,
    );
    state = await goalOf(threadId);
    const stopped = state.items.find((i) => i.item?.itemId === "bg:exec-1")?.item;
    expect(stopped?.status).toBe(ItemStatus.INTERRUPTED);
    // Output streamed before the stop is kept.
    expect(stopped?.content.case === "backgroundTask" && stopped.content.value.output).toContain("GET /a 200");
    expect(await failure(api.stopBackgroundTask({ threadId, itemId: "bg:exec-1" }))).toContain("not running");
    expect(await failure(api.stopBackgroundTask({ threadId, itemId: "exec-1" }))).toContain(
      "background task not found",
    );
  }, 30_000);
});
