import { Code, ConnectError } from "@connectrpc/connect";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { fromBinary } from "@bufbuild/protobuf";
import {
  CommandSchema,
  PermissionMode,
  Provider,
  ProviderProfileKind,
  type CodexVoiceEvent,
  ui,
} from "@canopy/contracts";
import { CODEX_VOICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { tempDir } from "@canopy/testing";
import { newDays, visibleTurns } from "../../apps/mobile/src/features/threads/thread-turns.ts";
import {
  TimelineEntries,
  timelineRowKey,
  timelineRows,
} from "../../apps/mobile/src/features/threads/timeline-entries.ts";
import { discordBot, discordChannel, discordMessengerFixture, discordToken } from "./support/discord-messenger.ts";
import { eventually } from "./support/gateway.ts";
import { harnessBotsFor } from "./support/harness-bots.ts";
import { startSqliteInstanceFixture } from "./support/instance-fixture.ts";
import { followThread } from "./support/thread-watch.ts";
import { git, sqliteWorktreeFixture } from "./support/worktrees.ts";

const sdp = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=ice-ufrag:voice-offer\r\n";

async function nextEvent(stream: AsyncIterator<CodexVoiceEvent>) {
  for (;;) {
    const event = await stream.next();

    if (event.done) throw new Error("Voice stream ended early");

    if (event.value.state !== "heartbeat") return event.value;
  }
}

async function answered(stream: AsyncIterator<CodexVoiceEvent>, voice = "") {
  const connecting = await nextEvent(stream);
  expect(connecting).toMatchObject({ state: "connecting", sdp: "" });
  expect(connecting.sessionId).not.toBe("");
  expect(await nextEvent(stream)).toMatchObject({
    state: "answer",
    voice,
    sessionId: connecting.sessionId,
    sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=ice-ufrag:voice-answer\r\n",
  });

  return connecting.sessionId;
}

function messages(snapshot: ui.ThreadSnapshot) {
  return snapshot.items.flatMap(({ turnId, item }) => {
    const content = item?.content;

    return content?.case === "userMessage" || content?.case === "agentMessage"
      ? [[turnId, content.case, content.value.text]]
      : [];
  });
}

function mobileTimeline(snapshot: ui.ThreadSnapshot) {
  const rows = timelineRows(visibleTurns(snapshot), snapshot.items);
  expect(new Set(rows.map(timelineRowKey)).size).toBe(rows.length);
  const days = newDays(rows, new TimelineEntries().build(snapshot.items));
  expect([...days.keys()]).toMatchObject([
    { item: { content: { case: "userMessage", value: { text: "Check my tasks" } } } },
  ]);

  return rows.map((row) => {
    if (!("item" in row)) return row.trigger;
    const { content } = row.item;

    return content.case === "userMessage" || content.case === "agentMessage"
      ? [content.case, content.value.text]
      : content.case;
  });
}

// The worker deletes events on ACK. Observe inserts so fast delivery cannot hide a leak.
function observeJournal(dir: string) {
  using db = new Database(join(dir, "journal.db"));
  db.exec(`CREATE TABLE observed_events(payload BLOB);
    CREATE TRIGGER observe_events AFTER INSERT ON events BEGIN
      INSERT INTO observed_events VALUES (NEW.payload);
    END`);

  return () => {
    using journal = new Database(join(dir, "journal.db"), { readonly: true });
    const rows = journal.query<{ payload: Uint8Array }, []>("SELECT payload FROM observed_events").all();
    const events = rows.map(({ payload }) => Buffer.from(payload).toString()).join("\n");
    expect(events).not.toContain("voice-offer");
    expect(events).not.toContain("voice-answer");
    expect(events).not.toContain("thread/realtime/");

    return events;
  };
}

test("Codex voice keeps native delegations in the thread and stops the same session on abort", async () => {
  const f = await startSqliteInstanceFixture();
  const call = new AbortController();

  try {
    await f.save(Provider.CODEX, "voice-0.173");
    const { id: threadId, providerThreadId } = await f.thread(Provider.CODEX);

    const unsupported = await Array.fromAsync(
      f.gw.api.watchCodexVoice({ threadId, sdp, voice: "alloy" }, { timeoutMs: 3_000 }),
    );

    expect(unsupported).toMatchObject([
      { state: "error", detail: expect.stringContaining("doesn’t support this voice") },
    ]);
    const journal = observeJournal(f.dir);
    const watch = new AbortController();
    const thread = await followThread(f.gw.api.watchThread({ threadId }, { signal: watch.signal }), watch);

    const stream = f.gw.api
      .watchCodexVoice({ threadId, sdp, voice: "juniper" }, { signal: call.signal, timeoutMs: 15_000 })
      [Symbol.asyncIterator]();

    try {
      await answered(stream, "juniper");
      expect(f.records()).toContainEqual(
        expect.objectContaining({ event: "voice/juniper", session: providerThreadId }),
      );
      await thread.until(
        (snapshot) =>
          snapshot.turns.some((turn) => turn.status === "completed") &&
          messages(snapshot).at(-1)?.[2] === "One task left",
      );
      expect(thread.state.turns).toMatchObject([{ trigger: "provider", status: "completed" }]);

      const conversation = [
        ["userMessage", "Hi"],
        ["agentMessage", "Hello"],
        ["userMessage", "Check my tasks"],
        "provider",
        ["agentMessage", "One task left"],
      ];

      expect(mobileTimeline(thread.state)).toEqual(conversation);

      const second = await Array.fromAsync(f.gw.api.watchCodexVoice({ threadId, sdp }, { timeoutMs: 3_000 }));
      expect(second).toMatchObject([{ state: "error", sdp: "", detail: "End the other voice call first." }]);

      const stopped = () =>
        f.records().some((record) => record.event === "thread/realtime/stop" && record.session === providerThreadId);

      expect(stopped()).toBe(false);
      call.abort();
      expect(await eventually(async () => stopped(), Boolean)).toBe(true);
      await thread.until((snapshot) => messages(snapshot).at(-1)?.[2] === "Thank you");
      expect(messages(thread.state)).toEqual([
        ["", "userMessage", "Hi"],
        ["", "agentMessage", "Hello"],
        [thread.state.turns[0]!.id, "userMessage", expect.stringContaining("<realtime_delegation>")],
        ["", "userMessage", "Check my tasks"],
        [thread.state.turns[0]!.id, "agentMessage", "Delegated task result"],
        ["", "agentMessage", "One task left"],
        ["", "userMessage", "Thank you"],
      ]);
      expect(journal()).toContain("Delegated task result");
      const reload = new AbortController();
      const reopened = await followThread(f.gw.api.watchThread({ threadId }, { signal: reload.signal }), reload);

      try {
        expect(messages(reopened.state)).toEqual(messages(thread.state));
        expect(mobileTimeline(reopened.state)).toEqual([...conversation, ["userMessage", "Thank you"]]);
      } finally {
        await reopened.close();
      }
    } finally {
      call.abort();
      await stream.return?.();
      await thread.close();
    }
  } finally {
    await f.close();
  }
}, 30_000);

test("speech names a new thread and clarifies its Git branch before any delegated turn", async () => {
  const f = await sqliteWorktreeFixture(tempDir("canopy-voice-naming-"), {
    codexFixture: new URL("./fixtures/instance-codex.ts", import.meta.url),
    capabilities: [CODEX_VOICE_CAPABILITY, "provisional_branches", "generate_text"],
  });

  const call = new AbortController();
  const api = f.gw.api;
  const titles: string[] = [];
  const branches: string[] = [];
  const handle = f.host.handleCommand.bind(f.host);
  f.host.handleCommand = async (command) => {
    if (command.kind.case !== "generateText") return handle(command);
    const { prompt } = command.kind.value;
    const branch = prompt.includes("Name a git branch");
    (branch ? branches : titles).push(prompt);
    const generatedText = branch ? (branches.length === 1 ? "unclear" : "feat/task-list") : "Task list";

    return { commandId: command.commandId, ok: true, generatedText };
  };

  try {
    await api.saveProviderInstance({
      harness: Provider.CODEX,
      id: "native",
      kind: ProviderProfileKind.NATIVE,
      env: [
        { name: "PROFILE_PROBE", value: "voice-naming" },
        { name: "INSTANCE_TRACE", value: join(f.dir, "trace.jsonl") },
      ],
      workerIds: [f.workerId],
    });

    const configured = await eventually(
      async () =>
        (await api.getOverview({})).workers.some(
          (worker) => worker.id === f.workerId && worker.configVersion === worker.appliedVersion,
        ),
      Boolean,
    );

    expect(configured).toBe(true);
    await f.settings({ branchNaming: ui.BranchNaming.SEMANTIC, startFromRemote: false });

    const { thread } = await api.createThread({
      projectId: f.project.id,
      workspaceId: f.workspace.id,
      provider: Provider.CODEX,
      workspaceMode: ui.WorkspaceMode.NEW_WORKTREE,
      baseRef: "main",
    });

    await f.settled(thread!);
    expect(thread!.worktree?.provisionalBranch).toBe(true);
    const threadId = thread!.id;
    const watch = new AbortController();
    const live = await followThread(api.watchThread({ threadId }, { signal: watch.signal }), watch);

    const stream = api
      .watchCodexVoice({ threadId, sdp }, { signal: call.signal, timeoutMs: 15_000 })
      [Symbol.asyncIterator]();

    try {
      await answered(stream);
      await live.until((s) => s.thread?.titleSource === "generated");
      expect(live.state.thread?.title).toBe("Task list");
      expect(await eventually(async () => branches[0], Boolean)).toContain("User: Check my tasks");
      expect(live.state.thread?.worktree?.provisionalBranch).toBe(true);
      await Bun.write(join(f.dir, "release-voice-detail"), "");
      await live.until((s) => s.thread?.worktree?.branch === "feat/task-list");
      expect(live.state.turns).toHaveLength(0);
      expect(git(thread!.cwd, "branch", "--show-current")).toBe("feat/task-list");
      expect(titles).toEqual([expect.stringContaining("Check my tasks")]);
      expect(branches).toHaveLength(2);
      expect(branches[1]).toContain("User: Check my tasks\n\nUser: Add a task list");
    } finally {
      call.abort();
      await stream.return?.();
      await live.close();
    }
  } finally {
    await f.close();
  }
}, 30_000);

// Start at the durable notification boundary. The gateway chooses between a steer and a queued turn.
async function pullRequestNotes(f: Awaited<ReturnType<typeof startSqliteInstanceFixture>>, threadId: string) {
  const pull = crypto.randomUUID();
  const watch = crypto.randomUUID();
  const owner = f.gw.userId;
  await f.query(
    `INSERT INTO github_pull_requests(id,owner_user_id,repository_id,repository_name,number,node_id,created_at)
     VALUES (?,?,'repo','org/repo',7,?,strftime('%Y-%m-%dT%H:%M:%f000Z','now'))`,
    [pull, owner, pull],
  );
  await f.query(
    "INSERT INTO thread_pull_requests(owner_user_id,thread_id,pull_request_id,source,evidence) VALUES (?,?,?,'manual','manual')",
    [owner, threadId, pull],
  );
  await f.query(
    `INSERT INTO pr_check_watches(id,owner_user_id,thread_id,pull_request_id,notify_on,hops,head_sha)
     VALUES (?,?,?,?,'["complete"]',1,'abcdef')`,
    [watch, owner, threadId, pull],
  );

  return async (reason: "conflict" | "merged") => {
    const body = {
      watch_id: watch,
      pull_request_id: pull,
      automatic: true,
      repository: "org/repo",
      number: 7,
      url: "https://github.com/org/repo/pull/7",
      head_sha: "abcdef",
      head_changed: false,
      event: "ended",
      checks: [],
      omitted: 0,
      counts: { total: 0, passed: 0, failed: 0, skipped: 0, pending: 0 },
      reason,
      watching: reason === "conflict",
      until: "",
    };

    await f.query("INSERT INTO pr_check_notes(id,watch_id,thread_id,body,wake,hops) VALUES (?,?,?,?,1,1)", [
      crypto.randomUUID(),
      watch,
      threadId,
      JSON.stringify(body),
    ]);
    await f.gw.core.github.checkWatches.attempt(threadId);
  };
}

test("Codex voice delivers PR notes and text follow-ups once during and between delegations", async () => {
  const f = await startSqliteInstanceFixture();
  const call = new AbortController();

  try {
    await f.save(Provider.CODEX, "voice-followups");
    const { id: threadId, providerThreadId } = await f.thread(Provider.CODEX);
    const notify = await pullRequestNotes(f, threadId);
    const watch = new AbortController();
    const thread = await followThread(f.gw.api.watchThread({ threadId }, { signal: watch.signal }), watch);

    const stream = f.gw.api
      .watchCodexVoice({ threadId, sdp }, { signal: call.signal, timeoutMs: 20_000 })
      [Symbol.asyncIterator]();

    const context = () =>
      f.inputs().flatMap(({ parts }) => parts.flatMap((part) => (part.type === "voice_context" ? [part.text] : [])));

    const methods = () =>
      f
        .records()
        .filter((r) => r.session === providerThreadId)
        .map((r) => r.event);

    try {
      await answered(stream);
      const concurrent = await f.send(threadId, "Review the changelog");
      await thread.until((s) => s.turns.some((t) => t.trigger === "provider" && t.status === "running"));
      await f.release("voice-append");
      await thread.until((s) => s.turns.some((t) => t.id === concurrent.id && t.status === "completed"));
      const delegated = thread.state.turns.find((t) => t.trigger === "provider")!;
      expect(delegated.status).toBe("running");
      expect(f.host.runningTurns()).toEqual([{ threadId, turnId: delegated.id }]);
      await notify("conflict");
      await thread.until((s) => s.steers.some((t) => t.status === "delivered" && t.prChecks[0]?.reason === "conflict"));
      expect(
        await eventually(
          async () => context(),
          (entries) => entries.length >= 2,
        ),
      ).toEqual([expect.stringContaining("Review the changelog"), expect.stringContaining("Merge conflicts")]);
      await f.release("voice-delegation");
      await thread.until((s) => s.turns.some((t) => t.trigger === "provider" && t.status === "completed"));

      await notify("merged");
      await thread.until((s) => s.turns.some((t) => t.trigger === "pr_checks" && t.status === "completed"));
      const request = await f.send(threadId, "Also check the docs");
      await thread.until((s) => s.turns.some((t) => t.id === request.id && t.status === "completed"));

      const [stored] = await f.query<{ payload: Uint8Array }>(
        "SELECT payload FROM worker_commands WHERE turn_id=? AND kind='startTurn'",
        [request.id],
      );

      const replay = fromBinary(CommandSchema, stored!.payload);
      expect(await f.host.handleCommand({ ...replay, commandId: crypto.randomUUID() })).toMatchObject({ ok: true });
      expect(context()).toEqual([
        expect.stringContaining("Review the changelog"),
        expect.stringContaining("Merge conflicts"),
        expect.stringContaining("pull request was merged"),
        expect.stringContaining("Also check the docs"),
      ]);
      expect(methods().filter((method) => method === "thread/realtime/appendText")).toHaveLength(4);
      expect(methods()).not.toContain("thread/realtime/stop");
      expect(methods()).not.toContain("turn");
      expect(f.host.runningTurns()).toEqual([]);
      expect(messages(thread.state).filter(([id]) => id === request.id)).toEqual([
        [request.id, "userMessage", "Also check the docs"],
      ]);

      // Realtime can reject an append. The original turn must survive until native admission.
      const rejected = await f.send(threadId, "VOICE_REJECT");
      expect(
        await eventually(
          async () => context().at(-1),
          (value) => value?.endsWith("VOICE_REJECT") === true,
        ),
      ).toContain("VOICE_REJECT");
      expect(methods()).not.toContain("thread/realtime/stop");
      call.abort();
      await thread.until((s) => s.turns.some((t) => t.id === rejected.id && t.status === "completed"));
      expect(methods().filter((method) => method === "turn")).toHaveLength(1);
      expect(
        f
          .inputs()
          .flatMap((r) => r.parts)
          .filter((p) => p.type === "text" && p.text === "VOICE_REJECT"),
      ).toHaveLength(1);
    } finally {
      call.abort();
      await f.release("voice-append");
      await f.release("voice-delegation");
      await stream.return?.();
      await thread.close();
    }
  } finally {
    await f.close();
  }
}, 30_000);

test("a private Codex bot call records only spoken messages and releases the chat on native close", async () => {
  const f = await harnessBotsFor("sqlite");
  const call = new AbortController();

  try {
    const { id: botId } = await f.add(Provider.CODEX);
    const journal = observeJournal(f.dir);

    const stream = f.gw.api
      .watchCodexVoice({ botId, sdp, voice: "ember" }, { signal: call.signal, timeoutMs: 10_000 })
      [Symbol.asyncIterator]();

    const sessionId = await answered(stream);
    // Newer CLIs start with the default voice even if an older client requests a choice.
    expect(f.records().some((record) => record.event.startsWith("voice/"))).toBe(false);
    expect(await nextEvent(stream)).toMatchObject({ state: "closed", sessionId, sdp: "" });
    expect((await stream.next()).done).toBe(true);
    const chat = await f.settled(botId);
    expect(chat.working).toBe(false);
    expect(chat.messages.map(({ senderId, text }) => [senderId, text])).toEqual([
      ["user", "Voice call"],
      ["user", "Check my tasks"],
      [botId, "One task left"],
    ]);
    expect(journal()).toContain("One task left");

    const [job] = await f.query<{ payload: Uint8Array }>(
      "SELECT c.payload FROM bot_harness_turns h JOIN worker_commands c ON c.id=h.command_id WHERE h.bot_id=$1",
      [botId],
    );

    expect(fromBinary(CommandSchema, job!.payload).kind).toMatchObject({
      case: "runBotTurn",
      value: { botId, voiceSessionId: sessionId, conversationId: "" },
    });
    expect(Buffer.from(job!.payload).toString()).not.toContain("voice-offer");
  } finally {
    call.abort();
    await f.close();
  }
}, 30_000);

test("Codex voice refuses to delegate when the resumed session grants unexpected network access", async () => {
  const f = await startSqliteInstanceFixture();

  try {
    await f.save(Provider.CODEX, "unexpected-network");
    const { id: threadId, providerThreadId } = await f.thread(Provider.CODEX);
    const events = await Array.fromAsync(f.gw.api.watchCodexVoice({ threadId, sdp }, { timeoutMs: 10_000 }));
    expect(events.map((event) => event.state)).toEqual(["connecting", "error"]);

    const methods = f
      .records()
      .filter((record) => record.session === providerThreadId)
      .map((record) => record.event);

    expect(methods).toContain("thread/resume");
    expect(methods).not.toContain("thread/realtime/start");
  } finally {
    await f.close();
  }
}, 20_000);

test("a Codex sideband timeout after SDP releases the call for an explicit retry", async () => {
  const f = await startSqliteInstanceFixture();
  const retry = new AbortController();

  try {
    await f.save(Provider.CODEX, "voice-timeout");
    const { id: threadId } = await f.thread(Provider.CODEX);
    const first = f.gw.api.watchCodexVoice({ threadId, sdp }, { timeoutMs: 10_000 })[Symbol.asyncIterator]();
    const sessionId = await answered(first);
    expect(await nextEvent(first)).toMatchObject({
      state: "error",
      sessionId,
      detail: "The Codex voice service timed out. Try again in a moment.",
      sdp: "",
    });
    expect((await first.next()).done).toBe(true);
    expect(f.records().filter((record) => record.event === "thread/realtime/start")).toHaveLength(1);

    const next = f.gw.api
      .watchCodexVoice({ threadId, sdp }, { signal: retry.signal, timeoutMs: 10_000 })
      [Symbol.asyncIterator]();

    try {
      expect(await answered(next)).not.toBe(sessionId);
      expect(f.records().filter((record) => record.event === "thread/realtime/start")).toHaveLength(2);
    } finally {
      retry.abort();
      await next.return?.();
    }
  } finally {
    await f.close();
  }
}, 25_000);

const guildId = "405000000000000001";
const ownerId = "405000000000000002";
const otherId = "405000000000000003";
const outsiderId = "405000000000000004";

async function discordVoiceFixture() {
  const discord = discordMessengerFixture({ heartbeatIntervalMs: 100 });
  const f = await harnessBotsFor("sqlite", { messengerTransport: discord.transport });
  const api = f.gw.api;

  const close = async () => {
    await f.close();
    await discord.close();
  };

  try {
    const { id: botId } = await f.add(Provider.CODEX);

    const { account } = await api.saveMessengerAccount({
      name: "Discord calls",
      provider: "discord",
      botToken: discordToken,
    });

    const accountId = account!.id;
    const access = (action: string, candidateId = "") => api.manageDiscordAccess({ accountId, action, candidateId });
    discord.dispatch("GUILD_CREATE", {
      id: guildId,
      name: "Voice guild",
      channels: [
        { id: discordChannel, type: 2, name: "Team room" },
        { id: otherId, type: 0, name: "Chat" },
      ],
      voice_states: [
        { channel_id: discordChannel, user_id: ownerId, member: { nick: "Ada" } },
        { channel_id: discordChannel, user_id: otherId, member: { nick: "Leo" } },
      ],
    });
    f.gw.core.messengers.start();
    expect(
      await eventually(
        () => access("directory"),
        (result) => result.connected && result.channels.some((c) => c.id === discordChannel),
      ),
    ).toMatchObject({ connected: true });
    const request = { botId, discordAccountId: accountId, discordChannelId: discordChannel, discordOwnerId: ownerId };
    let sequence = 0;

    const message = (author: string, content: string) => ({
      id: String((BigInt(Date.now() - 1420070400000) << 22n) + BigInt(++sequence)),
      type: 0,
      channel_id: discordChannel,
      content,
      author: { id: author, username: author === ownerId ? "ada" : "another" },
    });

    async function link() {
      const { linkCommand } = await access("begin");
      expect(linkCommand.startsWith("canopy link ")).toBe(true);
      const invalid = message(outsiderId, linkCommand);
      discord.dispatch("MESSAGE_CREATE", { ...invalid, guild_id: guildId });
      discord.dispatch("MESSAGE_UPDATE", invalid);
      discord.dispatch("MESSAGE_CREATE", { ...invalid, author: { ...invalid.author, bot: true } });
      discord.dispatch("MESSAGE_CREATE", { ...invalid, webhook_id: otherId });
      discord.dispatch("MESSAGE_CREATE", message(ownerId, linkCommand));

      const proof = await eventually(
        () => access("status"),
        (s) => !!s.candidate,
      );

      expect(proof.candidate).toMatchObject({ id: ownerId, name: "@ada" });
      expect(proof.linkCommand).toBe("");
      expect(proof.owner).toBeUndefined();
      expect(await access("confirm", outsiderId).catch(ConnectError.from)).toMatchObject({
        code: Code.FailedPrecondition,
      });
      const verified = await access("confirm", ownerId);
      expect(verified.owner?.id).toBe(ownerId);
      expect(verified.rooms).toMatchObject([{ id: discordChannel, name: "Team room", server: "Voice guild" }]);
    }

    return { f, discord, api, botId, accountId, access, request, message, link, close };
  } catch (error) {
    await close();
    throw error;
  }
}

test("Discord voice without a route verifies the owner, ignores guests and ends on unlink", async () => {
  const { f, discord, api, botId, access, request, link, close } = await discordVoiceFixture();
  const signal = AbortSignal.timeout(15_000);

  try {
    expect(await api.listBotMessengerRoutes({ botId })).toMatchObject({
      discordVoiceAvailable: true,
      discordAccessAvailable: true,
      routes: [],
    });
    const { id: otherBot } = await f.add(Provider.CLAUDE);
    expect((await api.listBotMessengerRoutes({ botId: otherBot })).discordVoiceAvailable).toBe(false);
    expect(await Array.fromAsync(api.watchCodexVoice(request, { signal }))).toMatchObject([
      { state: "error", detail: expect.stringContaining("Link your Discord") },
    ]);
    await link();
    const directory = await access("directory");
    expect(directory.channels.map((c) => c.name)).toEqual(["Team room", "Chat"]);
    expect(directory.users.some((u) => u.id === otherId)).toBe(true);
    expect(
      await Array.fromAsync(api.watchCodexVoice({ ...request, discordOwnerId: otherId }, { signal })),
    ).toMatchObject([{ state: "error" }]);
    const stream = api.watchCodexVoice(request, { signal })[Symbol.asyncIterator]();
    expect(await nextEvent(stream)).toMatchObject({ state: "connecting", sdp: "" });

    const prompt = await eventually(
      async () =>
        f
          .inputs()
          .flatMap((record) => record.parts)
          .find((p) => p.type === "voice")?.text,
      Boolean,
      7000,
    );

    expect(prompt).toContain("Team room");
    expect(prompt).toContain("Voice guild");
    expect(prompt).toContain("Ada");
    expect(prompt).not.toContain(ownerId);
    expect(prompt).not.toContain("Leo");
    expect(prompt).not.toContain(otherId);
    discord.dispatch("VOICE_STATE_UPDATE", {
      guild_id: guildId,
      user_id: outsiderId,
      channel_id: discordChannel,
      member: { nick: "Robin" },
    });
    expect(
      await eventually(async () => (await access("directory")).users.some((u) => u.id === outsiderId), Boolean),
    ).toBe(true);
    expect((await access("unlink")).owner).toBeUndefined();
    expect(await nextEvent(stream)).toMatchObject({
      state: "error",
      detail: expect.stringContaining("channel changed"),
    });
    expect((await stream.next()).done).toBe(true);
    expect(await access("confirm", ownerId).catch(ConnectError.from)).toMatchObject({ code: Code.FailedPrecondition });
    expect((await f.read(botId)).messages).toHaveLength(0);
    expect(discord.sent).toHaveLength(0);
  } finally {
    await close();
  }
}, 30_000);

test("Discord voice honors existing routes without granting chat access or treating text authors as speakers", async () => {
  const { f, discord, api, botId, accountId, request, message, link, close } = await discordVoiceFixture();
  const signal = AbortSignal.timeout(15_000);

  try {
    const { route } = await api.saveBotMessengerRoute({
      route: {
        botId,
        accountId,
        channelIds: [discordChannel],
        userIds: [otherId, ownerId],
        directMessages: true,
        mentions: true,
        delivery: "reply",
      },
    });

    const legacy = { botId, discordRouteId: route!.id, discordChannelId: discordChannel, discordOwnerId: ownerId };
    expect(await Array.fromAsync(api.watchCodexVoice(legacy, { signal }))).toMatchObject([{ state: "error" }]);
    await link();
    expect(
      await Array.fromAsync(api.watchCodexVoice({ ...request, discordRouteId: route!.id }, { signal })).catch(
        ConnectError.from,
      ),
    ).toMatchObject({ code: Code.InvalidArgument });
    expect(
      await Array.fromAsync(api.watchCodexVoice({ ...legacy, discordOwnerId: otherId }, { signal })),
    ).toMatchObject([{ state: "error" }]);
    const stream = api.watchCodexVoice(legacy, { signal })[Symbol.asyncIterator]();
    expect(await nextEvent(stream)).toMatchObject({ state: "connecting" });

    const prompt = await eventually(
      async () =>
        f
          .inputs()
          .flatMap((record) => record.parts)
          .find((p) => p.type === "voice")?.text,
      Boolean,
      7000,
    );

    expect(prompt).not.toContain("Leo");
    discord.dispatch("VOICE_STATE_UPDATE", { guild_id: guildId, user_id: outsiderId, channel_id: discordChannel });
    discord.dispatch("MESSAGE_CREATE", message(outsiderId, "canopy voice on"));
    discord.dispatch("MESSAGE_CREATE", message(outsiderId, "not an authorized DM"));
    discord.dispatch("MESSAGE_CREATE", message(otherId, "canopy voice off"));

    const seq = discord.dispatch("MESSAGE_CREATE", {
      ...message(outsiderId, "a mention"),
      guild_id: guildId,
      mentions: [{ id: discordBot }],
    });

    expect(await eventually(async () => discord.heartbeats.some((n) => n !== null && n >= seq), Boolean)).toBe(true);
    expect((await api.listBotMessengerRoutes({ botId })).routes).toEqual([route!]);
    expect(await f.query("SELECT message_id FROM bot_channel_messages")).toHaveLength(0);
    discord.dispatch("VOICE_STATE_UPDATE", { guild_id: guildId, user_id: ownerId, channel_id: null });
    expect(await nextEvent(stream)).toMatchObject({ state: "error", detail: expect.stringContaining("stay there") });
    expect((await stream.next()).done).toBe(true);
    expect((await f.read(botId)).messages).toHaveLength(0);
    expect(await f.query("SELECT turn_id FROM bot_harness_turns WHERE bot_id=$1", [botId])).toHaveLength(0);
  } finally {
    await close();
  }
}, 30_000);

test("spoken answers resume a waiting Codex question without treating other speech as an answer", async () => {
  const f = await startSqliteInstanceFixture();
  const call = new AbortController();

  try {
    await f.save(Provider.CODEX, "voice-questions");
    const { id: threadId } = await f.thread(Provider.CODEX);

    const stream = f.gw.api
      .watchCodexVoice({ threadId, sdp }, { signal: call.signal, timeoutMs: 15000 })
      [Symbol.asyncIterator]();

    try {
      await answered(stream);

      const reply = await eventually(
        async () =>
          f
            .inputs()
            .flatMap((input) => input.parts)
            .find((part) => part.type === "voice_reply"),
        (part) => !!part,
      );

      expect(reply?.text).toBe(
        JSON.stringify({ answers: { format: { answers: ["PNG"] }, title: { answers: ["Poranek"] } } }),
      );

      const platform = await eventually(
        async () =>
          f
            .inputs()
            .flatMap((input) => input.parts)
            .find((part) => part.type === "platform_reply"),
        (part) => !!part,
      );

      expect(JSON.parse(platform?.text ?? "{}")).toMatchObject({
        status: "answered",
        answers: [{ id: "size", kind: "choice", labels: ["Large"] }],
      });
      expect(f.records().some((record) => record.event === "thread/realtime/stop")).toBe(false);
    } finally {
      call.abort();
      await stream.return?.();
    }
  } finally {
    await f.close();
  }
}, 30000);

test("voice joins a working thread without resuming it or inheriting a turn permission override", async () => {
  const f = await startSqliteInstanceFixture();
  const controller = new AbortController();
  const watch = new AbortController();

  try {
    await f.save(Provider.CODEX, "voice-followups");
    const { id: threadId, permissionMode } = await f.thread(Provider.CODEX);
    const thread = await followThread(f.gw.api.watchThread({ threadId }, { signal: watch.signal }), watch);
    const events = () => f.records().map((record) => record.event);

    try {
      const first = await f.send(threadId, "HOLD:active");
      await thread.until((s) => s.turns.some((t) => t.id === first.id && t.status === "running"));
      const prior = events().length;

      const stream = f.gw.api
        .watchCodexVoice({ threadId, sdp }, { signal: controller.signal, timeoutMs: 10000 })
        [Symbol.asyncIterator]();

      await answered(stream);
      controller.abort();
      await stream.return?.();
      await thread.until((s) => messages(s).some(([, , text]) => text === "Thank you"));
      expect(events().slice(prior)).not.toContain("thread/resume");
      expect(thread.state.turns).toMatchObject([{ id: first.id, status: "running" }]);
      await f.release("active");
      await thread.until((s) => s.turns.some((t) => t.id === first.id && t.status === "completed"));

      const second = (
        await f.gw.api.sendMessage({
          threadId,
          text: "HOLD:override",
          clientRequestId: crypto.randomUUID(),
          permissionMode: permissionMode === PermissionMode.READ_ONLY ? PermissionMode.ASK : PermissionMode.READ_ONLY,
        })
      ).turn!;

      await thread.until((s) => s.turns.some((t) => t.id === second.id && t.status === "running"));
      const denied = await Array.fromAsync(f.gw.api.watchCodexVoice({ threadId, sdp }, { timeoutMs: 5000 }));
      expect(denied.map((event) => event.state)).toEqual(["connecting", "error"]);
      expect(events().filter((event) => event === "thread/realtime/start")).toHaveLength(1);
      await f.release("override");
      await thread.until((s) => s.turns.some((t) => t.id === second.id && t.status === "completed"));
    } finally {
      controller.abort();
      await f.release("active");
      await f.release("override");
      await thread.close();
    }
  } finally {
    await f.close();
  }
}, 30000);
