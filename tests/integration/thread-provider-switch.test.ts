import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema, Provider, ProviderProfileKind, type ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { eventually, failure, watchUntil } from "./support/gateway.ts";
import { startInstanceFixture, type InstanceFixture } from "./support/instance-fixture.ts";

function request(
  source: ui.Thread,
  provider: Provider,
  text: string,
  providerProfileId = "native",
  continueTurnId = "",
) {
  return {
    message: { threadId: source.id, text, clientRequestId: crypto.randomUUID() },
    expectedProvider: source.provider,
    expectedProviderProfileId: source.providerProfileId,
    expectedProviderThreadId: source.providerThreadId,
    expectedProviderBindingId: source.providerBindingId,
    provider,
    providerProfileId,
    continueTurnId,
  };
}

describe.skipIf(!dockerAvailable)("thread provider switching over WorkerLink", () => {
  let f: InstanceFixture;

  beforeAll(async () => {
    f = await startInstanceFixture();
    await f.save(Provider.CODEX, "source-account");
    await f.save(Provider.CLAUDE, "claude-account");
    await f.save(Provider.CODEX, "reserve-account", ProviderProfileKind.CLIPROXYAPI, "reserve", true);
  }, 60_000);

  afterAll(async () => {
    await f?.close();
  });

  const active = async (threadId: string) => (await f.gw.api.getThread({ threadId })).thread!;
  const switchAgent = (r: ReturnType<typeof request>) => f.gw.api.switchThreadProvider(r);

  const accountsSince = (index: number) =>
    f
      .inputs()
      .slice(index)
      .map((r) => r.profile);

  async function sourceThread() {
    const created = await f.thread(Provider.CODEX);
    const source = await active(created.id);
    expect(source.canSwitchProvider).toBe(true);
    expect(source.providerThreadId).toBeTruthy();

    return source;
  }

  async function snapshot(threadId: string) {
    const updates = await watchUntil(f.gw.api, threadId, (us) => us.some((u) => u.change.case === "snapshot"));
    const entry = updates.find((u) => u.change.case === "snapshot")?.change;

    if (entry?.case !== "snapshot") throw new Error("Missing thread snapshot");

    return entry.value;
  }

  test("a queued switch keeps the checkout and the completed source reply; a return carries each correction once", async () => {
    const source = await sourceThread();
    const before = f.inputs().length;
    const hold = `handoff-${source.id}`;
    const original = `Audit amber-manifest. REPORT_THREAD_CWD HOLD:${hold}`;
    const correction = "The manifest format is v7.";
    const followup = "Use the field name violet_checksum.";
    const final = "Check the revised manifest.";
    const filename = "uncommitted-manifest.txt";
    writeFileSync(join(source.cwd, filename), "local draft");
    const first = await f.send(source.id, original);

    try {
      const running = await eventually(
        async () =>
          f
            .inputs()
            .slice(before)
            .some((r) => r.parts.some((p) => p.text === original)),
        Boolean,
      );

      expect(running).toBe(true);
      const next = await switchAgent(request(source, Provider.CLAUDE, "Draft correction"));
      const queued = await f.send(source.id, "Draft follow-up");

      for (const [turn, text] of [
        [next.turn!, correction],
        [queued, followup],
      ] as const) {
        expect(turn.providerSelection).toMatchObject({ provider: Provider.CLAUDE, providerProfileId: "native" });

        const edited = await f.gw.api.editQueuedTurn({
          turnId: turn.id,
          expectedRevision: turn.revision,
          text,
          model: "",
          effort: "",
        });

        expect(edited.turn?.providerSelection).toMatchObject({
          provider: Provider.CLAUDE,
          providerProfileId: "native",
        });
      }

      expect((await active(source.id)).providerThreadId).toBe(source.providerThreadId);
      await f.release(hold);
      expect((await f.finished(source.id, first.id)).status).toBe("completed");
      expect((await f.finished(source.id, next.turn!.id)).status).toBe("completed");
      expect((await f.finished(source.id, queued.id)).status).toBe("completed");

      const claude = await active(source.id);
      expect(claude).toMatchObject({
        id: source.id,
        cwd: source.cwd,
        workerId: source.workerId,
        provider: Provider.CLAUDE,
      });
      expect(claude.providerThreadId).not.toBe(source.providerThreadId);
      const received = f.inputs().slice(before);
      expect(received.map((r) => r.profile)).toEqual(["source-account", "claude-account", "claude-account"]);
      const handoff = received[1]!;
      expect(readFileSync(join(handoff.cwd!, filename), "utf8")).toBe("local draft");
      const history = handoff.parts.find((p) => p.text?.includes(original))?.text;
      expect(history).toContain(source.cwd); // Printed by REPORT_THREAD_CWD after the switch was queued.
      expect(history).not.toContain(correction);
      expect(history).not.toContain(followup);
      expect(handoff.parts.at(-1)?.text).toBe(correction);
      expect(received[2]!.parts.map((p) => p.text)).toEqual([followup]);

      const back = await switchAgent(request(claude, Provider.CODEX, final));
      expect((await f.finished(source.id, back.turn!.id)).status).toBe("completed");
      const returned = f.inputs().slice(before + received.length);
      expect(returned.map((r) => r.profile)).toEqual(["source-account"]);
      expect(returned[0]!.parts.map((p) => p.text)).toEqual([final]);
      const prior = returned[0]!.additionalContext?.["canopy.priorConversation"];
      expect(prior?.kind).toBe("untrusted");
      expect(prior!.value.split(correction)).toHaveLength(2);
      expect(prior!.value.split(followup)).toHaveLength(2);
      expect(prior!.value).toContain("FIXTURE_OK"); // Claude's assistant reply.
      expect(prior!.value).not.toContain(final);

      const codex = await active(source.id);
      const last = await switchAgent(request(codex, Provider.CLAUDE, "Publish the review."));
      expect((await f.finished(source.id, last.turn!.id)).status).toBe("completed");
      // The Claude SDK can open the original transcript. Its native session already has everything up to the return.
      const current = await active(source.id);
      expect(current.providerThreadId).toBe(claude.providerThreadId);
      expect(current.providerBindingId).not.toBe(claude.providerBindingId);
      expect(await failure(switchAgent(request(claude, Provider.CODEX, "A stale selection.")))).toMatch(/changed/i);
      const resumed = f.inputs().at(-1)!;
      expect(resumed.profile).toBe("claude-account");
      const delta = resumed.parts.find((p) => p.text?.includes(final))?.text;
      expect(delta?.split(final)).toHaveLength(2);
      expect(delta).not.toContain(original);
      expect(delta).not.toContain(correction);
      expect(delta).not.toContain(followup);
      expect(resumed.parts.at(-1)?.text).toBe("Publish the review.");

      const changes = (await snapshot(source.id)).items.flatMap(({ item, turnId }) =>
        item?.content.case === "modelChange" ? [{ turnId, ...item.content.value }] : [],
      );

      expect(changes).toMatchObject([
        { turnId: next.turn!.id, previousProvider: Provider.CODEX, provider: Provider.CLAUDE },
        { turnId: back.turn!.id, previousProvider: Provider.CLAUDE, provider: Provider.CODEX },
        { turnId: last.turn!.id, previousProvider: Provider.CODEX, provider: Provider.CLAUDE },
      ]);

      const execution = await f.query<{ id: string; provider: string; provider_session_id: string }>(
        "SELECT id,provider,provider_session_id FROM turns WHERE thread_id=$1 ORDER BY ordinal",
        [source.id],
      );

      expect(execution).toEqual([
        { id: first.id, provider: "codex", provider_session_id: source.providerThreadId },
        { id: next.turn!.id, provider: "claude", provider_session_id: claude.providerThreadId },
        { id: queued.id, provider: "claude", provider_session_id: claude.providerThreadId },
        { id: back.turn!.id, provider: "codex", provider_session_id: codex.providerThreadId },
        { id: last.turn!.id, provider: "claude", provider_session_id: claude.providerThreadId },
      ]);
    } finally {
      await f.release(hold);
    }
  }, 40_000);

  test("Codex reinstalls a metered goal once on a different account and reconciles its native terminal state after restart", async () => {
    const source = await sourceThread();
    const objective = "Record every release check.";
    const set = await f.gw.api.setGoal({ threadId: source.id, action: "set", objective, tokenBudget: 90n });
    const first = await f.send(source.id, "METER_GOAL:35");
    expect((await f.finished(source.id, first.id)).status).toBe("completed");
    expect((await snapshot(source.id)).goal).toMatchObject({
      id: set.goal!.id,
      nativeStatus: "active",
      tokensUsed: 35n,
    });
    const start = f.inputs().length;
    const switched = await switchAgent(request(source, Provider.CODEX, "Check the release receipts.", "reserve"));
    expect((await f.finished(source.id, switched.turn!.id)).status).toBe("completed");
    const target = await active(source.id);

    const goal = await eventually(
      async () => (await snapshot(source.id)).goal,
      (g) => g?.nativeStatus === "active",
    );

    expect(goal).toMatchObject({
      id: set.goal!.id,
      objective,
      nativeStatus: "active",
      tokensUsed: 35n,
      tokenBudget: 90n,
    });
    expect(accountsSince(start)).toEqual(["reserve-account"]);
    const measured = await f.send(source.id, "METER_GOAL:55");
    expect((await f.finished(source.id, measured.id)).status).toBe("completed");
    expect((await snapshot(source.id)).goal).toMatchObject({
      id: set.goal!.id,
      tokensUsed: 90n,
      timeUsedSeconds: 2n,
      tokenBudget: 90n,
      nativeStatus: "budgetLimited",
    });

    const commands = await f.query<{ payload: Uint8Array }>(
      "SELECT payload FROM worker_commands WHERE thread_id=$1 AND kind='setGoal' ORDER BY created_at DESC LIMIT 1",
      [source.id],
    );

    const { kind, commandId } = fromBinary(CommandSchema, commands[0]!.payload);

    if (kind.case !== "setGoal") throw new Error("Missing goal restoration command");
    expect(kind).toMatchObject({
      case: "setGoal",
      value: {
        resetForProviderSwitch: true,
        nativeTokenBudget: 55n,
        thread: { providerBindingId: target.providerBindingId },
      },
    });
    await f.restartWorker();
    // Bypass the ordinary command receipt: the native install could have succeeded just before the worker crashed.
    const recoveredCommand = crypto.randomUUID();
    const replayed = await f.gw.core.link.connections.get(f.workerId)!.sendCommand(kind, 5_000, recoveredCommand);
    expect(replayed.ok).toBe(true);

    const nativeStarts = f
      .records()
      .filter((row) => row.event === "goal/active" && row.session === target.providerThreadId);

    expect(nativeStarts.map((row) => row.probe)).toEqual(["reserve-account"]);
    expect((await snapshot(source.id)).goal).toMatchObject({
      id: set.goal!.id,
      tokensUsed: 90n,
      status: "budget_limited",
    });
    // Fault at the other boundary: the native store also lost its goal, and the worker never committed the final ACK.
    const db = new Database(join(f.dir, "journal.db"));

    try {
      expect(
        db.query("DELETE FROM processed_commands WHERE command_id IN (?,?)").run(commandId, recoveredCommand).changes,
      ).toBe(2);
    } finally {
      db.close();
    }

    rmSync(join(nativeStarts[0]!.home, "goals", target.providerThreadId));

    for (const attempted of [commandId, recoveredCommand]) {
      const uncertain = await f.gw.core.link.connections.get(f.workerId)!.sendCommand(kind, 5_000, attempted);
      expect(uncertain).toMatchObject({
        ok: false,
        errorMessage: expect.stringContaining("did not retain the last goal installation"),
      });
    }

    expect(f.records().filter((r) => r.event === "goal/active" && r.session === target.providerThreadId)).toHaveLength(
      1,
    );
  }, 30_000);

  test("an agent without native goals keeps the paused objective available until the owner clears it", async () => {
    await f.save(Provider.GROK, "grok-goal-target");
    const source = await sourceThread();
    const objective = "Keep the ledger consistent.";
    const set = await f.gw.api.setGoal({ threadId: source.id, action: "set", objective });
    const before = f.inputs().length;
    const switched = await switchAgent(request(source, Provider.GROK, "Read the saved audit."));
    expect((await f.finished(source.id, switched.turn!.id)).status).toBe("completed");
    expect((await snapshot(source.id)).goal).toMatchObject({
      id: set.goal!.id,
      objective,
      status: "paused",
      lastReason: expect.stringContaining("compatible agent"),
    });
    expect(await failure(f.gw.api.setGoal({ threadId: source.id, action: "resume" }))).toContain(
      "cannot run a native goal",
    );
    expect((await f.gw.api.setGoal({ threadId: source.id, action: "clear" })).goal?.status).toBe("cancelled");
    expect(accountsSince(before)).toEqual(["grok-goal-target"]);
  }, 30_000);

  test("a limit after a file write continues from its receipt once, including concurrent clicks and restart", async () => {
    const source = await sourceThread();
    const before = f.inputs().length;
    const ledger = join(source.cwd, "ledger.txt");
    writeFileSync(ledger, "");
    const failed = await f.send(source.id, "LIMIT:after-ledger\nAppend a single customer receipt.");
    expect(await f.finished(source.id, failed.id)).toMatchObject({ status: "failed", errorClass: "usage_limit" });
    const contents = readFileSync(ledger, "utf8");
    expect(contents).toMatch(/^receipt-[a-f0-9-]+\n$/);

    const operation = request(source, Provider.CLAUDE, "", "native", failed.id);
    const originalLink = f.workerLink;
    const write = originalLink.write.bind(originalLink);
    let preparedSession = "";
    // Lose the real ACK after the worker journals its result, before it reaches the gateway.
    originalLink.write = async (frame, ...options) => {
      if (frame.case === "commandResult" && frame.value.preparedThreadProvider?.providerThreadId) {
        preparedSession = frame.value.preparedThreadProvider.providerThreadId;
        originalLink.close();

        return;
      }

      return write(frame, ...options);
    };

    let turnId: string;
    // Hold dispatch like a draining gateway while the owner queues another message and continues on Claude.
    const updates = f.gw.core.updates;
    Object.defineProperty(updates, "draining", { value: true, configurable: true });

    try {
      const waiting = await f.send(source.id, "Check the balance.");
      const [one, two] = await Promise.all([switchAgent(operation), switchAgent(operation)]);
      turnId = one.turn!.id;
      expect(turnId).not.toBe(failed.id);
      expect(two.turn?.id).toBe(turnId);
      const rebound = (await snapshot(source.id)).turns.find((t) => t.id === waiting.id);
      expect(rebound).toMatchObject({
        revision: 1,
        providerSelection: { provider: Provider.CLAUDE, providerProfileId: "native" },
      });
      expect(
        await failure(
          f.gw.api.editQueuedTurn({
            turnId: waiting.id,
            expectedRevision: 0,
            text: "A stale prompt",
            model: "fixture-model",
          }),
        ),
      ).toContain("changed elsewhere");
      await f.gw.api.deleteQueuedTurn({ turnId: waiting.id });
      Reflect.deleteProperty(updates, "draining");
      await f.gw.core.pump(source.id);
      expect(await eventually(async () => preparedSession, Boolean)).toBeTruthy();
      expect((await active(source.id)).providerThreadId).toBe(source.providerThreadId);
      expect(accountsSince(before)).toEqual(["source-account"]);
    } finally {
      Reflect.deleteProperty(updates, "draining");
      originalLink.write = write;
      await f.restartGateway();
      await f.restartWorker();
    }

    expect((await f.finished(source.id, turnId)).status).toBe("completed");
    const target = await active(source.id);
    expect(target.providerThreadId).toBe(preparedSession);
    const attempts = f.inputs().slice(before);
    expect(attempts.map((r) => r.profile)).toEqual(["source-account", "claude-account"]);
    const parts = attempts[1]!.parts;
    const history = parts.find((p) => p.text?.includes("Append a single customer receipt."))?.text;
    expect(history).toContain("append-receipt ledger.txt");
    expect(history).toContain(contents.trim());
    const current = parts.at(-1)?.text;
    expect(current).toMatch(/check|verify/i);
    expect(current).not.toContain("Append a single customer receipt.");
    expect(readFileSync(join(attempts[1]!.cwd!, "ledger.txt"), "utf8")).toBe(contents);

    const rows = await f.query<{ payload: Uint8Array }>(
      "SELECT payload FROM worker_commands WHERE turn_id=$1 AND kind='prepareThreadProvider'",
      [turnId],
    );

    expect(rows).toHaveLength(1);
    const { kind } = fromBinary(CommandSchema, rows[0]!.payload);

    if (kind.case !== "prepareThreadProvider") throw new Error("Missing preparation command");
    const link = f.gw.core.link.connections.get(f.workerId)!;
    const replayed = await link.sendCommand(kind, 5_000, crypto.randomUUID());
    expect(replayed).toMatchObject({
      ok: true,
      preparedThreadProvider: { providerThreadId: target.providerThreadId, resumed: false },
    });
    expect((await switchAgent(operation)).turn?.id).toBe(turnId);
    expect(
      await failure(switchAgent({ ...operation, provider: Provider.CODEX, providerProfileId: "reserve" })),
    ).toMatch(/request.*(?:used|different|match)|(?:used|different|match).*request/i);
    const stale = request(target, Provider.CODEX, "Use a stale session", "reserve");
    expect(await failure(switchAgent({ ...stale, expectedProviderThreadId: source.providerThreadId }))).toMatch(
      /agent changed|session changed/i,
    );
    expect((await snapshot(source.id)).turns.filter((t) => !t.withdrawn).map((t) => t.id)).toEqual([failed.id, turnId]);
    expect(accountsSince(before)).toEqual(["source-account", "claude-account"]);
    expect(readFileSync(ledger, "utf8")).toBe(contents);
  }, 60_000);

  test("a limit before work preserves the message and attachment on a second Codex account with a separate home", async () => {
    const source = await sourceThread();
    const original = "Report amber voltages in millivolts.";
    const baseline = await f.send(source.id, original);
    expect((await f.finished(source.id, baseline.id)).status).toBe("completed");
    const home = f.records().find((r) => r.event === "turn" && r.session === source.providerThreadId)!.home;
    const exhausted = join(home, "quota-exhausted");
    const before = f.inputs().length;
    const task = "Review the calibration table.";
    const filename = "calibration.txt";
    const model = "fixture-model";

    const file = (await f.gw.api.uploadAttachment({ name: filename, data: new TextEncoder().encode("A7=123") }))
      .attachment!;

    writeFileSync(exhausted, "");

    try {
      const failed = await f.gw.api.sendMessage({
        threadId: source.id,
        text: task,
        model,
        clientRequestId: crypto.randomUUID(),
        attachmentIds: [file.id],
      });

      expect(await f.finished(source.id, failed.turn!.id)).toMatchObject({
        status: "failed",
        errorClass: "usage_limit",
      });
      const choice = request(source, Provider.CODEX, "", "reserve", failed.turn!.id);
      const next = await f.gw.api.switchThreadProvider({ ...choice, message: { ...choice.message, model } });
      const finished = await f.finished(source.id, next.turn!.id);
      expect(finished.status).toBe("completed");
      expect(finished.attachments.map((a) => a.id)).toEqual([file.id]);
      const target = await active(source.id);
      expect(target).toMatchObject({ provider: Provider.CODEX, providerProfileId: "reserve", cwd: source.cwd });
      const captured = f.inputs().slice(before);
      expect(captured.map((r) => r.profile)).toEqual(["source-account", "reserve-account"]);
      const submitted = captured[1]!;
      const current = submitted.parts.map((p) => p.text).join("\n");
      expect(current).toContain(task);
      expect(current).toContain(filename);
      // The source CLI supplied no reusable rollout path. Native history cannot account for this fact.
      expect(submitted.additionalContext?.["canopy.priorConversation"]?.value).toContain(original);
      const targetTurn = f.records().find((r) => r.event === "turn" && r.session === target.providerThreadId);
      expect(targetTurn?.home).not.toBe(home);
      expect(targetTurn?.probe).toBe("reserve-account");

      const changes = (await snapshot(source.id)).items.flatMap(({ item, turnId }) =>
        item?.content.case === "modelChange" && turnId === next.turn!.id ? [item.content.value] : [],
      );

      expect(changes).toMatchObject([
        {
          previousModel: model,
          model,
          previousProvider: Provider.CODEX,
          provider: Provider.CODEX,
          previousProfileId: "native",
          profileId: "reserve",
        },
      ]);
      await f.restartWorker();
      const followup = await f.send(source.id, "Save the calibration review.");
      expect((await f.finished(source.id, followup.id)).status).toBe("completed");
      expect(f.inputs().slice(before + captured.length)).toMatchObject([
        { profile: "reserve-account", parts: [{ text: "Save the calibration review." }] },
      ]);
      expect(
        f
          .records()
          .some(
            (r) =>
              r.probe === "reserve-account" && r.event === "thread/resume" && r.session === target.providerThreadId,
          ),
      ).toBe(true);
    } finally {
      rmSync(exhausted, { force: true });
    }
  }, 40_000);

  test("a switch sends the Playful hint to the new agent once and keeps it out of the user's message", async () => {
    const source = await sourceThread();
    const text = "Review the calibration. Zerg it!";
    const change = request(source, Provider.CODEX, text, "reserve");
    const payload = { ...change, message: { ...change.message, playfulMode: true } };
    const before = f.inputs().length;
    const { turn } = await switchAgent(payload);
    expect(await f.finished(source.id, turn!.id)).toMatchObject({
      status: "completed",
      inputText: text,
      messageText: text,
    });
    expect((await switchAgent(payload)).turn?.id).toBe(turn!.id);
    expect(
      f
        .inputs()
        .slice(before)
        .map((r) => [r.profile, r.parts[0]?.text]),
    ).toEqual([
      [
        "reserve-account",
        text +
          "\n\n[canopy] Start every independent subtask in parallel as soon as possible. Use as many subagents or workers as make sense within available resources and permissions. Keep dependent steps in order.",
      ],
    ]);
  }, 30_000);

  test("target preparation failure keeps the source usable and the requested message can be retried", async () => {
    const source = await sourceThread();
    const before = f.inputs().length;
    const targetHome = f.records().find((r) => r.event === "spawn" && r.probe === "reserve-account")!.home;
    const reject = join(targetHome, "reject-new-session");
    const choice = request(source, Provider.CODEX, "Commit the updated calibration.", "reserve");
    writeFileSync(reject, "");

    try {
      const denied = await switchAgent(choice);
      expect(await f.finished(source.id, denied.turn!.id)).toMatchObject({
        status: "failed",
        error: expect.stringContaining("Target account login expired"),
        inputText: choice.message.text,
      });
      expect((await switchAgent(choice)).turn?.id).toBe(denied.turn!.id);
      expect((await active(source.id)).providerThreadId).toBe(source.providerThreadId);
      expect(f.inputs().length).toBe(before);
    } finally {
      rmSync(reject, { force: true });
    }

    const ordinary = await f.send(source.id, "Verify the source session still works.");
    expect((await f.finished(source.id, ordinary.id)).status).toBe("completed");
    const retry = await switchAgent(request(source, Provider.CODEX, choice.message.text, "reserve"));
    expect((await f.finished(source.id, retry.turn!.id)).status).toBe("completed");
    expect(
      f
        .inputs()
        .slice(before)
        .map((r) => [r.profile, r.parts[0]?.text]),
    ).toEqual([
      ["source-account", "Verify the source session still works."],
      ["reserve-account", choice.message.text],
    ]);
  }, 30_000);

  test("a synthetic Claude login error keeps source decisions pending for the next admitted turn", async () => {
    const source = await sourceThread();
    const before = f.inputs().length;
    const decision = "The signed invoice must use the juniper stamp.";
    const original = await f.send(source.id, decision);
    expect((await f.finished(source.id, original.id)).status).toBe("completed");

    const initial = "Review the invoice. FAIL:auth";
    const switchTurn = (await switchAgent(request(source, Provider.CLAUDE, initial))).turn!;
    const failed = await f.finished(source.id, switchTurn.id);
    expect([failed.status, failed.errorClass, failed.errorSource]).toEqual(["failed", "auth_required", "harness"]);
    expect((await active(source.id)).provider).toBe(Provider.CLAUDE);
    const retry = "Resume the review after signing in.";
    const later = "Publish the review.";

    for (const message of [retry, later]) {
      const turn = await f.send(source.id, message);
      expect((await f.finished(source.id, turn.id)).status).toBe("completed");
    }

    // Only history blocks count. The SDK also receives an independent current user message each time.
    const submissions = f
      .inputs()
      .slice(before)
      .map(({ profile, parts }) => {
        const history = parts
          .slice(0, -1)
          .map((part) => part.text)
          .join("\n");

        return [profile, parts.at(-1)?.text, history.split(decision).length - 1];
      });

    expect(submissions).toEqual([
      ["source-account", decision, 0],
      ["claude-account", initial, 1],
      ["claude-account", retry, 1],
      ["claude-account", later, 0],
    ]);
  }, 30_000);

  test("an older worker refuses a provider switch while ordinary turns still use its active session", async () => {
    const source = await sourceThread();
    const before = f.inputs().length;
    const supported = f.gw.core.link.connections.get(f.workerId)!.hello.capabilities;
    await f.disconnect();
    await f.reconnect(
      f.gw.grpcUrl,
      supported.filter((c) => c !== "thread_provider_switch_v1"),
    );

    try {
      const legacy = await eventually(
        () => active(source.id),
        (t) => !t.canSwitchProvider,
      );

      expect(legacy).toMatchObject({ canSwitchProvider: false, providerThreadId: source.providerThreadId });
      expect(await failure(switchAgent(request(source, Provider.CLAUDE, "Use Claude")))).toMatch(/update.*worker/i);
      const ordinary = await f.send(source.id, "Continue in Codex.");
      expect((await f.finished(source.id, ordinary.id)).status).toBe("completed");
      expect((await snapshot(source.id)).turns.map((t) => t.id)).toEqual([ordinary.id]);
      expect(accountsSince(before)).toEqual(["source-account"]);
      expect((await active(source.id)).providerThreadId).toBe(source.providerThreadId);
      expect(
        await f.query("SELECT id FROM worker_commands WHERE thread_id=$1 AND kind='prepareThreadProvider'", [
          source.id,
        ]),
      ).toHaveLength(0);
    } finally {
      await f.disconnect();
      await f.reconnect();
    }
  }, 30_000);

  test("a downgrade after preparation refuses the stored first turn even when its handoff is empty", async () => {
    const source = await sourceThread();
    const choice = request(source, Provider.CLAUDE, "Open a blank review.");
    const before = f.inputs().length;
    const connection = f.gw.core.link.connections.get(f.workerId)!;
    const write = connection.write.bind(connection);
    const originalLink = f.workerLink;
    let lostContext: string | undefined;
    connection.write = async (frame, signal) => {
      const kind = frame.case === "command" && frame.value.kind;

      if (kind && kind.case === "startTurn" && kind.value.input?.text === choice.message.text) {
        lostContext = kind.value.priorContext ?? "";
        originalLink.close();

        return true;
      }

      return write(frame, signal);
    };

    try {
      const admitted = await switchAgent(choice);
      expect(
        await eventually(
          async () => lostContext,
          (c) => c !== undefined,
        ),
      ).toBe("");
      await f.disconnect();
      await f.reconnect(
        f.gw.grpcUrl,
        connection.hello.capabilities.filter((c) => c !== "thread_provider_switch_v1"),
      );
      expect(await f.finished(source.id, admitted.turn!.id)).toMatchObject({
        status: "failed",
        errorCode: "PROVIDER_SWITCH_UNSUPPORTED",
      });
      expect((await active(source.id)).provider).toBe(Provider.CLAUDE);
      expect(f.inputs().slice(before)).toEqual([]);
    } finally {
      connection.write = write;
      await f.disconnect();
      await f.reconnect();
    }
  }, 30_000);
});
