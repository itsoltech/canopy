/**
 * Managing the queue on SQLite (docs/ui-api.md, "Kolejka"): queued messages behind a running turn are
 * reordered, edited, deleted (and restored) and steered into the running turn; the new order is the order they
 * run in. The scheduler starting the head races with every one of them: a started turn cannot be changed and
 * the scheduler starts only the head it read, with the input it read.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { MentionKind, PermissionMode, ProfileModelsSchema, Provider, ServiceTierSchema, ui } from "@canopy/contracts";
import { quotesNote } from "@canopy/domain";
import { SERVICE_TIERS_CAPABILITY } from "@canopy/domain/release/protocol";
import { sqliteTimestamp } from "@canopy/db/sqlite-client";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { GatewayStore, QueueStore } from "@canopy/gateway/store";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, failure, watchUntil, type ScriptedTestGateway } from "./support/gateway.ts";
import { SCRIPTED_MODELS } from "./support/scripted-worker.ts";

let gw: ScriptedTestGateway;
let projectId = "";
let workspaceId = "";

const query = <A extends object>(text: string, ...params: unknown[]) =>
  gw.runtime.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql.unsafe<A>(text, params as never[]);
    }),
  );

const turns = (threadId: string) =>
  query<{
    id: string;
    ordinal: number;
    status: string;
    text: string;
    withdrawn: string | null;
    revision: number;
    effort: string;
    permission_mode: string;
  }>(
    "SELECT id, ordinal, status, input->>'text' AS text, withdrawn, revision, effort, permission_mode FROM turns WHERE thread_id = $1 ORDER BY ordinal",
    threadId,
  );

const queuedTexts = async (threadId: string) =>
  (await turns(threadId)).filter((t) => t.status === "queued").map((t) => t.text);

const steers = (threadId: string) =>
  query<{ id: string; status: string; queued_turn_id: string | null; from_turn_id: string | null }>(
    "SELECT id, status, queued_turn_id, from_turn_id FROM turn_steers WHERE thread_id = $1 ORDER BY created_at",
    threadId,
  );

/** A thread with a held (running) first turn and the given messages queued behind it. */
async function busyThread(title: string, messages: string[], serviceTier = "") {
  gw.worker.holdTurns = true;

  const thread = (
    await gw.api.createThread({
      projectId,
      workspaceId,
      title,
      provider: Provider.CODEX,
      permissionMode: PermissionMode.ASK,
      clientRequestId: `create-${title}`,
      initialMessage: "long task",
      serviceTier,
    })
  ).thread!;

  const [running] = await eventually(
    () => turns(thread.id),
    (t) => t[0]?.status === "running",
  );

  const queued: ui.Turn[] = [];

  for (const [i, text] of messages.entries()) {
    queued.push((await gw.api.sendMessage({ threadId: thread.id, text, clientRequestId: `${title}-${i}` })).turn!);
  }

  return { thread, runningId: running!.id, queued };
}

/** Lets the held turns run to the end, one after another, and returns the texts in the order the worker got them. */
async function drain(threadId: string, runningId: string, count: number): Promise<string[]> {
  gw.worker.holdTurns = false;
  gw.worker.finish(threadId, runningId);
  await eventually(
    () => turns(threadId),
    (t) => t.filter((x) => x.status === "completed").length === count + 1,
    10_000,
  );

  return (gw.worker.inputs.get(threadId) ?? []).slice(1);
}

describe("managing the queue (gateway + scripted worker)", () => {
  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({
      worker: {
        hello: { capabilities: [SERVICE_TIERS_CAPABILITY] },
        models: SCRIPTED_MODELS.map((source) => {
          const profile = create(ProfileModelsSchema, source);

          for (const model of profile.models)
            model.serviceTiers.push(create(ServiceTierSchema, { id: "fast", name: "Fast" }));

          return profile;
        }),
      },
    });
    projectId = (await gw.api.createProject({ name: "Queue" })).project!.id;
    workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/app", label: "" }))
      .workspace!.id;
  }, 60_000);

  afterAll(async () => {
    await gw?.close();
  });

  test("queued edits replace or clear Playful instructions without changing the editable prompt", async () => {
    const { thread, runningId } = await busyThread("playful", []);
    const threadId = thread.id;
    const prompts = ["megacook", "orchestrate", "ultrathink, ultra think", "zerg it", "swarm it"];
    const expected = [["megacook"], ["orchestrate"], ["ultrathink", "ultrathink"], [], []];

    for (const [i, text] of prompts.entries()) {
      const { turn } = await gw.api.sendMessage({
        threadId,
        text: "swarm it",
        playfulMode: true,
        clientRequestId: `edit-playful-${i}`,
      });

      const saved = await gw.api.editQueuedTurn({
        turnId: turn!.id,
        text,
        expectedRevision: turn!.revision,
        playfulMode: i < 3,
      });

      expect(saved.turn).toMatchObject({ messageText: text, inputText: text });
      expect(saved.turn?.playfulShortcuts.map((shortcut) => shortcut.kind)).toEqual(expected[i]!);
    }

    expect(await queuedTexts(threadId)).toEqual(prompts);
    expect(await drain(threadId, runningId, prompts.length)).toEqual([
      "megacook\n\n[canopy] Analyze the task in depth, check edge cases, verify the result, and polish the details without taking shortcuts.",
      "orchestrate\n\n[canopy] Lead the work. Delegate clearly scoped tasks to available subagents. Track progress and dependencies, resolve blockers, review each result, and integrate and verify the final work yourself.",
      "ultrathink, ultra think\n\n[canopy] Before choosing a solution, examine assumptions, constraints, and dependencies. Compare viable approaches and their trade-offs. Look for counterexamples and failure modes that could change your decision.",
      "zerg it",
      "swarm it",
    ]);
  });

  test("pasted code, logs, quoted text and legacy requests stay literal at the worker boundary", async () => {
    const { thread, runningId } = await busyThread("literal", ["swarm it"]);

    const messages = [
      "Read `swarm it` and ``zerg it``.\n\n    megacook",
      "```ts\n// zerg it\nmegacook\n```\n~~~text\nswarm it\n~~~",
      "Output:\nmegacook\n\n[INFO] swarm it\n2026-12-26 12:00:00 zerg it\nworker | megacook\nDEBUG: swarm it",
      "Jun  1 12:34:56 host worker[123]: zerg it\nlevel=warn msg=megacook\nINFO swarm it\n\nLogs:\norchestrate\nULTRATHINK",
      "> swarm it\n\n„Zerg it” and “megacook” and \"swarm it\" and 'zerg it' and «megacook».",
      "megacooking xswarm it zerg it_2 żmegacook megacook.ts https://example.org/megacook",
      "Do not orchestrate. Don't swarm it. Never zerg it. Co znaczy megacook? What does ultrathink mean?",
      "mode=orchestrate\nstrategy = ultrathink\nconst orchestrate = run\nfunction megacook() {}",
      "“ultrathink”, `think harder`. Orchestrated. ultrathinking\n\n```\nzerg it\norchestrate\nthink deeply",
    ];

    for (const text of messages) {
      const { turn } = await gw.api.sendMessage({
        threadId: thread.id,
        text,
        playfulMode: true,
        clientRequestId: crypto.randomUUID(),
      });

      expect(turn).toMatchObject({ messageText: text, playfulShortcuts: [] });
    }

    expect(await drain(thread.id, runningId, messages.length + 1)).toEqual(["swarm it", ...messages]);
  });

  test("reorder: the new order is the execution order; every client hears the moved turns", async () => {
    const { thread, runningId, queued } = await busyThread("reorder", ["A", "B", "C"]);
    const [a, b, c] = queued.map((t) => t.id) as [string, string, string];
    const live: ui.Turn[] = [];
    const snapshot = Promise.withResolvers<void>();

    const watching = watchUntil(
      gw.api,
      thread.id,
      (u) => u.filter((x) => x.change.case === "turn").length >= 3,
      (u) => {
        if (u.change.case === "snapshot") snapshot.resolve();

        if (u.change.case === "turn") live.push(u.change.value);
      },
    );

    await Promise.race([snapshot.promise, watching]);
    const moved = await gw.api.reorderQueuedTurns({ threadId: thread.id, turnIds: [c, a, b] });
    expect(moved.turns.map((t) => t.inputText)).toEqual(["C", "A", "B"]);
    expect(moved.turns.map((t) => t.ordinal)).toEqual(queued.map((t) => t.ordinal).sort((x, y) => x - y));
    await watching;
    expect(new Map(live.map((t) => [t.id, t.ordinal]))).toEqual(new Map(moved.turns.map((t) => [t.id, t.ordinal])));
    expect(await queuedTexts(thread.id)).toEqual(["C", "A", "B"]);

    // A subset moves among its own places; the others stay.
    await gw.api.reorderQueuedTurns({ threadId: thread.id, turnIds: [b, c] });
    expect(await queuedTexts(thread.id)).toEqual(["B", "A", "C"]);

    expect(await failure(gw.api.reorderQueuedTurns({ threadId: thread.id, turnIds: [a, a] }))).toContain(
      "listed twice",
    );
    expect(await failure(gw.api.reorderQueuedTurns({ threadId: thread.id, turnIds: [a, runningId] }))).toContain(
      "already started",
    );
    expect(
      await failure(gw.api.reorderQueuedTurns({ threadId: thread.id, turnIds: [a, crypto.randomUUID()] })),
    ).toContain("not found");

    expect(await drain(thread.id, runningId, 3)).toEqual(["B", "A", "C"]);
  });

  test("edit: a new text with the overrides kept; a stale revision or a started turn is refused", async () => {
    const { thread, runningId } = await busyThread("edit", []);

    const sent = (
      await gw.api.sendMessage({
        threadId: thread.id,
        text: "draft",
        clientRequestId: "edit-x",
        effort: "high",
        permissionMode: PermissionMode.READ_ONLY,
      })
    ).turn!;

    expect(sent.revision).toBe(0);
    const edited = await gw.api.editQueuedTurn({ turnId: sent.id, text: "final", expectedRevision: 0 });
    expect([edited.turn?.inputText, edited.turn?.messageText, edited.turn?.revision, edited.turn?.effort]).toEqual([
      "final",
      "final",
      1,
      "high",
    ]);
    expect(await failure(gw.api.editQueuedTurn({ turnId: sent.id, text: "other", expectedRevision: 0 }))).toContain(
      "changed elsewhere",
    );
    expect(await failure(gw.api.editQueuedTurn({ turnId: sent.id, text: "  ", expectedRevision: 1 }))).toContain(
      "empty",
    );
    expect(await failure(gw.api.editQueuedTurn({ turnId: runningId, text: "x", expectedRevision: 0 }))).toContain(
      "already started",
    );

    expect(await drain(thread.id, runningId, 1)).toEqual(["final"]);
    const [, ran] = await turns(thread.id);
    expect([ran?.effort, ran?.permission_mode]).toEqual(["high", "READ_ONLY"]);
    expect(await failure(gw.api.editQueuedTurn({ turnId: sent.id, text: "late", expectedRevision: 1 }))).toContain(
      "no longer queued",
    );
  });

  test("a full edit binds only owner uploads and dispatches the saved model, effort and files", async () => {
    const { thread, runningId } = await busyThread("edit-prompt", []);

    const upload = async (name: string) =>
      (await gw.api.uploadAttachment({ name, data: new TextEncoder().encode(name) })).attachment!;

    const kept = await upload("original.txt");
    const added = await upload("new.txt");
    const other = await upload("other.txt");

    const foreign = await gw.runtime.runPromise(
      GatewayStore.use((store) => store.ensureUser("queue-edit@localhost", "Other")),
    );

    await query("UPDATE attachments SET owner_user_id=$1 WHERE id=$2", foreign, other.id);

    const original = {
      threadId: thread.id,
      clientRequestId: "edit-files",
      text: "original",
      attachmentIds: [kept.id],
    };

    const sent = (await gw.api.sendMessage(original)).turn!;

    const edit = {
      turnId: sent.id.toUpperCase(),
      expectedRevision: sent.revision,
      text: "[new.txt] with original",
      model: "gpt-5.5",
      effort: "high",
      serviceTier: "default",
      permissionMode: PermissionMode.READ_ONLY,
      attachmentsComplete: true,
      attachmentIds: [kept.id.toUpperCase(), added.id.toUpperCase()],
      mentionsComplete: true,
      mentions: [{ kind: MentionKind.ATTACHMENT, start: 0, end: 9, name: added.id.toUpperCase(), label: "new.txt" }],
    };

    expect(
      await failure(gw.api.editQueuedTurn({ ...edit, attachmentIds: [...edit.attachmentIds, other.id] })),
    ).toContain("unknown attachment");
    expect(await failure(gw.api.editQueuedTurn({ ...edit, effort: "unsupported!" }))).toContain(
      "invalid reasoning effort",
    );
    const saved = (await gw.api.editQueuedTurn(edit)).turn!;
    expect([saved.id, saved.ordinal, saved.revision, saved.messageText]).toEqual([
      sent.id,
      sent.ordinal,
      sent.revision + 1,
      edit.text,
    ]);
    expect(saved.attachments.map((file) => file.id)).toEqual([added.id, kept.id]);
    expect((await gw.api.sendMessage(original)).turn?.id).toBe(sent.id);
    expect(await queuedTexts(thread.id)).toHaveLength(1);
    expect(
      await failure(
        gw.runtime.runPromise(
          QueueStore.use((store) =>
            store.edit({
              turnId: sent.id,
              ownerUserId: foreign,
              expectedRevision: saved.revision,
              input: { text: "foreign" },
            }),
          ),
        ),
      ),
    ).toContain("turn not found");
    expect(
      await failure(gw.api.editQueuedTurn({ ...edit, text: "stale", attachmentIds: [], mentions: [], model: "" })),
    ).toContain("changed elsewhere");
    expect(
      await failure(gw.api.sendMessage({ threadId: thread.id, clientRequestId: "claimed", attachmentIds: [added.id] })),
    ).toContain("already sent");
    await drain(thread.id, runningId, 1);
    expect(gw.worker.inputs.get(thread.id)?.at(-1)).toEndWith("[Attachment 1: new.txt] with original");
    expect(gw.worker.attachments.get(sent.id)?.map((file) => file.attachmentId)).toEqual([added.id, kept.id]);
    expect(new TextDecoder().decode((await gw.worker.fetchBlob(thread.id, added.sha256)).data)).toBe("new.txt");
    expect(gw.worker.turnSettings.get(sent.id)).toEqual({ model: "gpt-5.5", effort: "high" });
    expect(gw.worker.turnModes.get(sent.id)?.turn).toBe(PermissionMode.READ_ONLY);
    expect(gw.worker.turnServiceTiers.get(sent.id)).toBe("default");
  });

  test("an explicit empty file list and empty overrides restore a plain inherited turn", async () => {
    const { thread, runningId } = await busyThread("edit-inherit", []);

    const file = (await gw.api.uploadAttachment({ name: "unplaced.txt", data: new TextEncoder().encode("unplaced") }))
      .attachment!;

    const sent = (
      await gw.api.sendMessage({
        threadId: thread.id,
        clientRequestId: "edit-inherit",
        text: "original",
        attachmentIds: [file.id],
        model: "gpt-5.5",
        effort: "high",
        serviceTier: "default",
        permissionMode: PermissionMode.READ_ONLY,
      })
    ).turn!;

    const cleared = await gw.api.editQueuedTurn({
      turnId: sent.id,
      text: "plain text",
      expectedRevision: sent.revision,
      attachmentsComplete: true,
      model: "",
      effort: "",
      serviceTier: "",
      permissionMode: PermissionMode.UNSPECIFIED,
    });

    expect(cleared.turn).toMatchObject({
      attachments: [],
      model: "",
      effort: "",
      serviceTier: "",
      permissionMode: PermissionMode.UNSPECIFIED,
    });
    expect(await drain(thread.id, runningId, 1)).toEqual(["plain text"]);
    expect(gw.worker.turnModes.get(sent.id)?.turn).toBe(PermissionMode.ASK);
    expect(gw.worker.turnServiceTiers.get(sent.id)).toBe("");
  });

  test("edit keeps the message's quotes and composes its mentions again; steer now carries them", async () => {
    const { thread, runningId } = await busyThread("edit-rich", []);
    const quote = { text: "FAIL src/a.test.ts", sourceItemId: "item-b", sourceKind: "command_output" };
    const skill = (start: number) => ({ kind: MentionKind.SKILL, name: "review", start, end: start + 7 });

    const sent = (
      await gw.api.sendMessage({
        threadId: thread.id,
        text: "use $review",
        clientRequestId: "rich-1",
        quotes: [quote],
        mentions: [skill(4)],
      })
    ).turn!;

    expect(sent.mentions.map((m) => [m.start, m.end])).toEqual([[4, 11]]);

    const edited = (
      await gw.api.editQueuedTurn({
        turnId: sent.id,
        text: "please use $review now",
        expectedRevision: 0,
        mentions: [skill(11)],
      })
    ).turn!;

    expect([edited.messageText, edited.mentions.map((m) => [m.name, m.start, m.end])]).toEqual([
      "please use $review now",
      [["review", 11, 18]],
    ]);
    expect(edited.quotes.map((q) => q.sourceItemId)).toEqual(["item-b"]);
    expect(edited.platformNote).toContain(quotesNote([quote]));
    expect(edited.inputText.endsWith("please use $review now")).toBe(true);
    expect(
      await failure(gw.api.editQueuedTurn({ turnId: sent.id, text: "x", expectedRevision: 1, mentions: [skill(4)] })),
    ).toContain("outside the text");
    // Quotes alone may stay: the text can go.
    expect((await gw.api.editQueuedTurn({ turnId: sent.id, text: "", expectedRevision: 1 })).turn?.inputText).toBe(
      quotesNote([quote]),
    );
    await gw.api.editQueuedTurn({
      turnId: sent.id,
      text: "please use $review now",
      expectedRevision: 2,
      mentions: [skill(11)],
    });

    gw.worker.steerMode = "accept";
    const steered = await gw.api.steerQueuedTurn({ turnId: sent.id });
    expect([steered.steer?.mentions.map((m) => m.name), steered.steer?.quotes.map((q) => q.sourceItemId)]).toEqual([
      ["review"],
      ["item-b"],
    ]);
    await eventually(
      () => steers(thread.id),
      (x) => x[0]?.status === "delivered",
    );
    expect(gw.worker.steered.get(steered.steer!.id)).toContain(quotesNote([quote]));
    expect(await drain(thread.id, runningId, 0)).toEqual([]);
  });

  test("delete and undo: the turn leaves the queue (hidden, cancelled) and comes back at its place", async () => {
    const { thread, runningId, queued } = await busyThread("delete", ["A", "B", "C"]);
    const b = queued[1]!.id;
    const deleted = await gw.api.deleteQueuedTurn({ turnId: b });
    expect([deleted.turn?.status, deleted.turn?.withdrawn]).toEqual(["cancelled", "deleted"]);
    expect(await queuedTexts(thread.id)).toEqual(["A", "C"]);
    expect(await failure(gw.api.deleteQueuedTurn({ turnId: b }))).toContain("no longer in the queue");

    const restored = await gw.api.restoreQueuedTurn({ turnId: b });
    expect([restored.turn?.status, restored.turn?.withdrawn]).toEqual(["queued", ""]);
    expect(await queuedTexts(thread.id)).toEqual(["A", "B", "C"]);
    expect((await gw.api.restoreQueuedTurn({ turnId: b })).turn?.status).toBe("queued"); // idempotent

    await gw.api.deleteQueuedTurn({ turnId: b });
    expect(await drain(thread.id, runningId, 2)).toEqual(["A", "C"]);
    // A fork at C names it as the timeline numbers it: the deleted B before it does not count.
    const c = queued[2]!;
    const fork = (await gw.api.createThread({ forkThreadId: thread.id, forkAtTurnId: c.id })).thread!;
    expect([c.ordinal, fork.forkAfterTurnOrdinal]).toEqual([4, 3]);
    // A deleted turn stays out of the snapshot's timeline as withdrawn.
    const snapshot = (await watchUntil(gw.api, thread.id, (u) => u.length >= 1))[0]!;
    const view = snapshot.change.case === "snapshot" ? snapshot.change.value : undefined;
    expect(view?.turns.find((t) => t.id === b)?.withdrawn).toBe("deleted");
  });

  test("steer now: the queued message joins the running turn; when it cannot, it is back at its place", async () => {
    gw.worker.steerMode = "accept";
    const { thread, runningId, queued } = await busyThread("steer-now", ["A", "B", "C"]);
    const b = queued[1]!.id;
    const steered = await gw.api.steerQueuedTurn({ turnId: b });
    expect([
      steered.turn?.status,
      steered.turn?.withdrawn,
      steered.steer?.turnId,
      steered.steer?.fromTurnId,
      steered.steer?.text,
    ]).toEqual(["cancelled", "steered", runningId, b, "B"]);
    await eventually(
      () => steers(thread.id),
      (s) => s[0]?.status === "delivered",
    );
    expect(gw.worker.steered.get(steered.steer!.id)).toBe("B");
    expect(await queuedTexts(thread.id)).toEqual(["A", "C"]);

    // The turn ended before the steer could join it: the message is queued again, where it was.
    gw.worker.steerMode = "not_running";
    const c = queued[2]!.id;
    const late = await gw.api.steerQueuedTurn({ turnId: c });

    const [, fallback] = await eventually(
      () => steers(thread.id),
      (s) => s[1]?.status === "queued",
    );

    expect([fallback?.queued_turn_id, fallback?.from_turn_id]).toEqual([c, c]);
    expect(late.steer?.fromTurnId).toBe(c);
    expect(await queuedTexts(thread.id)).toEqual(["A", "C"]);
    expect((await turns(thread.id)).find((t) => t.id === c)?.withdrawn).toBeNull();
    gw.worker.steerMode = "accept";

    expect(await drain(thread.id, runningId, 2)).toEqual(["A", "C"]);
    // Nothing runs: steering from the queue is refused and the message stays.
    gw.worker.holdTurns = true;
    const idle = (await gw.api.sendMessage({ threadId: thread.id, text: "D", clientRequestId: "steer-now-d" })).turn!;

    const started = await eventually(
      () => turns(thread.id),
      (t) => t.find((x) => x.id === idle.id)?.status === "running",
    );

    expect(started.find((x) => x.id === idle.id)?.status).toBe("running");
    const e = (await gw.api.sendMessage({ threadId: thread.id, text: "E", clientRequestId: "steer-now-e" })).turn!;
    gw.worker.finish(thread.id, idle.id); // E starts next and stays running (held)
    await eventually(
      () => turns(thread.id),
      (t) => t.find((x) => x.id === e.id)?.status === "running",
    );
    expect(await failure(gw.api.steerQueuedTurn({ turnId: e.id }))).toContain("already started");
    gw.worker.holdTurns = false;
    gw.worker.finish(thread.id, e.id);
  });

  test("steering from the composer and queue inherits the active turn's speed", async () => {
    const { thread, runningId } = await busyThread("steer-inherit-speed", ["A"], "fast");

    const direct = (
      await gw.api.sendMessage({
        threadId: thread.id,
        text: "Steer from composer",
        clientRequestId: "steer-inherit-speed-composer",
        delivery: ui.MessageDelivery.STEER,
        serviceTier: "default",
      })
    ).steer!;

    const queued = (
      await gw.api.sendMessage({
        threadId: thread.id,
        text: "Steer from queue",
        clientRequestId: "steer-inherit-speed-queue",
        serviceTier: "default",
      })
    ).turn!;

    const fromQueue = (await gw.api.steerQueuedTurn({ turnId: queued.id })).steer!;

    await eventually(
      () => steers(thread.id),
      (rows) => rows.length === 2 && rows.every((row) => row.status === "delivered"),
    );

    const commands = gw.worker.commands.flatMap(({ case: kind, value }) =>
      kind === "steerTurn" && value.threadId === thread.id ? [value] : [],
    );

    expect(commands).toHaveLength(2);

    for (const inputId of [direct.id, fromQueue.id])
      expect(commands.find((command) => command.inputId === inputId)).toMatchObject({
        turnId: runningId,
        serviceTier: "",
      });

    expect(gw.worker.turnServiceTiers.get(runningId)).toBe("fast");
    expect(gw.worker.steered.get(direct.id)).toBe("Steer from composer");
    expect(gw.worker.steered.get(fromQueue.id)).toBe("Steer from queue");
    expect(await drain(thread.id, runningId, 1)).toEqual(["A"]);
  });

  test("a late steer returns the same queued turn with its speed and publishes the reason", async () => {
    const { thread, runningId, queued } = await busyThread("steer-speed", ["A"], "fast");

    const standard = (
      await gw.api.sendMessage({
        threadId: thread.id,
        text: "Standard follow-up",
        clientRequestId: "steer-speed-standard",
        serviceTier: "default",
      })
    ).turn!;

    const ready = Promise.withResolvers<void>();

    const watched = watchUntil(
      gw.api,
      thread.id,
      (updates) =>
        updates.some(
          ({ change }) => change.case === "turn" && change.value.id === standard.id && change.value.status === "queued",
        ),
      ({ change }) => {
        if (change.case === "snapshot") ready.resolve();
      },
    );

    await Promise.race([ready.promise, watched]);
    gw.worker.steerMode = "not_running";

    try {
      const admission = await gw.api.steerQueuedTurn({ turnId: standard.id });
      const updates = await watched;
      const results = updates.flatMap(({ change }) => (change.case === "steer" ? [change.value] : []));
      expect(results.find((steer) => steer.status === "queued")).toMatchObject({
        id: admission.steer!.id,
        turnId: runningId,
        fromTurnId: standard.id,
        queuedTurnId: standard.id,
        reason: "the turn ended before the message could join it",
      });
      expect(updates.at(-1)?.change).toMatchObject({
        case: "turn",
        value: { id: standard.id, ordinal: standard.ordinal, status: "queued", serviceTier: "default" },
      });
      expect(gw.worker.turnServiceTiers.get(runningId)).toBe("fast");
      expect(await queuedTexts(thread.id)).toEqual([queued[0]!.inputText, standard.inputText]);
      expect(await drain(thread.id, runningId, 2)).toEqual(["A", "Standard follow-up"]);
      expect(gw.worker.turnServiceTiers.get(standard.id)).toBe("default");
    } finally {
      gw.worker.steerMode = "accept";
      await watched;
    }
  });

  test("a StartTurn on its way (not yet running) already counts as started", async () => {
    const { thread, runningId, queued } = await busyThread("dispatched", ["A", "B"]);
    const [a, b] = queued.map((t) => t.id) as [string, string];
    // The worker takes StartTurn of A and answers only later.
    let release: (() => void) | undefined;
    gw.worker.handlers.set("startTurn", (_value, reply) => {
      release = () => reply(true);
    });
    gw.worker.finish(thread.id, runningId);
    await eventually(async () => release, Boolean);
    expect((await turns(thread.id)).find((t) => t.id === a)?.status).toBe("queued");
    expect(await failure(gw.api.reorderQueuedTurns({ threadId: thread.id, turnIds: [b, a] }))).toContain(
      "already started",
    );
    expect(await failure(gw.api.editQueuedTurn({ turnId: a, text: "x", expectedRevision: 0 }))).toContain(
      "already started",
    );
    expect(await failure(gw.api.deleteQueuedTurn({ turnId: a }))).toContain("already started");
    expect((await gw.api.reorderQueuedTurns({ threadId: thread.id, turnIds: [b] })).turns).toHaveLength(1);
    gw.worker.handlers.delete("startTurn");
    release?.();
  });

  test("races with the head starting: the scheduler starts the head as it stands, with its current text", async () => {
    for (let round = 0; round < 10; round++) {
      const { thread, runningId, queued } = await busyThread(`race-${round}`, ["A", "B", "C"]);
      const [a, b, c] = queued.map((t) => t.id) as [string, string, string];
      gw.worker.holdTurns = false;
      // The running turn ends while the user moves C to the top and edits A.
      gw.worker.finish(thread.id, runningId);
      await Bun.sleep(round * 8); // from before the scheduler reads the queue to after it started the head

      const [reordered, edited] = await Promise.all([
        failure(gw.api.reorderQueuedTurns({ threadId: thread.id, turnIds: [c, a, b] })),
        failure(gw.api.editQueuedTurn({ turnId: a, text: "A2", expectedRevision: 0 })),
      ]);

      await eventually(
        () => turns(thread.id),
        (t) => t.filter((x) => x.status === "completed").length === 4,
        10_000,
      );
      const ran = (gw.worker.inputs.get(thread.id) ?? []).slice(1);
      const textOfA = edited === "" ? "A2" : "A";

      if (reordered === "") expect(ran).toEqual(["C", textOfA, "B"]);
      else {
        // The scheduler took A first (it may even have finished already); the rest kept the order they had.
        expect(reordered).toMatch(/already started|no longer queued/);
        expect(ran[0]).toBe(textOfA);
        expect(ran.slice(1)).toEqual(["B", "C"]);
      }

      if (edited !== "") expect(edited).toMatch(/already started|no longer queued/);
    }
  }, 60_000);

  test("the scheduler starts a head only as it read it (whileHead)", async () => {
    const { thread, runningId, queued } = await busyThread("while-head", ["A", "B"]);
    const [a, b] = queued.map((t) => t.id) as [string, string];

    const start = (turnId: string, revision: number) =>
      gw.runtime.runPromise(
        QueueStore.use((q) =>
          q.whileHead({ ownerUserId: gw.userId, threadId: thread.id, turnId, revision }, Effect.succeed("started")),
        ),
      );

    expect(await start(a, 0)).toBeUndefined(); // a provider turn may have won since nextTurn read the head
    // Apply the end without pumping: exercise the admission check separately from dispatch.
    await query(
      "UPDATE turns SET status = 'completed', last_seq = first_seq, completed_at = $2 WHERE id = $1",
      runningId,
      sqliteTimestamp(new Date()),
    );
    expect(await start(a, 0)).toBe("started");
    expect(await start(b, 0)).toBeUndefined(); // not the head
    await gw.api.editQueuedTurn({ turnId: a, text: "A2", expectedRevision: 0 });
    expect(await start(a, 0)).toBeUndefined(); // read before the edit
    expect(await start(a, 1)).toBe("started");
    await gw.api.reorderQueuedTurns({ threadId: thread.id, turnIds: [b, a] });
    expect(await start(a, 1)).toBeUndefined(); // moved down meanwhile
    expect(await drain(thread.id, runningId, 2)).toEqual(["B", "A2"]);
  });

  test("explicit queue delivery waits for the running turn without steering it", async () => {
    const { thread, runningId } = await busyThread("explicit-queue", []);

    const sent = await gw.api.sendMessage({
      threadId: thread.id,
      text: "next task",
      clientRequestId: "explicit-queue-message",
      delivery: ui.MessageDelivery.QUEUE,
    });

    expect(sent.steer).toBeUndefined();
    expect(sent.turn?.status).toBe("queued");
    expect(sent.turn?.dispatched).toBe(false);
    expect(await steers(thread.id)).toHaveLength(0);
    expect(gw.worker.started.has(sent.turn!.id)).toBe(false);
    expect(await drain(thread.id, runningId, 1)).toEqual(["next task"]);
  });

  test("composer settings: the default delivery while a turn runs", async () => {
    const current = await gw.api.getSettings({});
    expect(current.user?.composer?.runningDelivery).toBe(ui.MessageDelivery.UNSPECIFIED);

    const saved = await gw.api.updateUserSettings({
      composer: { runningDelivery: ui.MessageDelivery.QUEUE },
      expectedVersion: current.user!.version,
    });

    expect(saved.settings?.composer?.runningDelivery).toBe(ui.MessageDelivery.QUEUE);
    expect((await gw.api.getSettings({})).user?.composer?.runningDelivery).toBe(ui.MessageDelivery.QUEUE);
    expect(
      await failure(
        gw.api.updateUserSettings({
          composer: { runningDelivery: 9 as ui.MessageDelivery },
          expectedVersion: saved.settings!.version,
        }),
      ),
    ).toContain("unknown message delivery");
  });
});
