import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema, Provider, type CodexVoiceEvent, type ui } from "@canopy/contracts";
import { eventually } from "./support/gateway.ts";
import { harnessBotsFor } from "./support/harness-bots.ts";
import { startSqliteInstanceFixture } from "./support/instance-fixture.ts";
import { followThread } from "./support/thread-watch.ts";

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
      await thread.until((snapshot) => snapshot.turns.some((turn) => turn.status === "completed"));
      expect(thread.state.turns).toMatchObject([{ trigger: "provider", status: "completed" }]);

      const second = await Array.fromAsync(f.gw.api.watchCodexVoice({ threadId, sdp }, { timeoutMs: 3_000 }));
      expect(second).toMatchObject([{ state: "error", sdp: "", detail: "End the other voice call first." }]);

      const stopped = () =>
        f.records().some((record) => record.event === "thread/realtime/stop" && record.session === providerThreadId);

      expect(stopped()).toBe(false);
      call.abort();
      expect(await eventually(async () => stopped(), Boolean)).toBe(true);
      await thread.until((snapshot) => messages(snapshot).at(-1)?.[2] === "Thank you");
      expect(messages(thread.state)).toEqual([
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
