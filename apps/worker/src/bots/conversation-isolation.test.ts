import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Provider, RunBotTurnSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { existsSync, symlinkSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { botSession } from "./session.ts";
import { BOT_RETENTION_MS, cleanupBotWorkspaces } from "./workspace.ts";
import { BotSteering } from "./steering.ts";
import { Journal } from "../journal/index.ts";
import { ManagedRuntime } from "effect";

const tempDir = tempDirs();

test("external conversations isolate session history and files from the private bot and each other", async () => {
  const root = tempDir("canopy-bot-conversations-");

  const input = create(RunBotTurnSchema, {
    botId: crypto.randomUUID(),
    turnId: crypto.randomUUID(),
    provider: Provider.CODEX,
    profileId: "fixture",
    configurationKey: "same-settings",
  });

  const options = { dataDir: root, sourceHome: "", linkLogin: false };
  const privateSession = botSession(input, options);
  privateSession.save("private-session");
  privateSession.workspace.write("private.txt", Buffer.from("private"));
  const externalInput = create(RunBotTurnSchema, { ...input, conversationId: crypto.randomUUID() });
  const external = botSession(externalInput, options);
  expect(external.id).toBe("");
  expect(external.home).not.toBe(privateSession.home);
  expect(external.workspace.list()).toEqual([]);
  external.save("external-session");
  external.workspace.write("shared.txt", Buffer.from("external conversation"));

  const other = botSession(
    create(RunBotTurnSchema, { ...externalInput, conversationId: crypto.randomUUID() }),
    options,
  );

  expect(other.home).not.toBe(external.home);
  expect(other.id).toBe("");
  expect(other.workspace.list()).toEqual([]);
  expect(botSession(input, options).id).toBe("private-session");
  expect(botSession(externalInput, options).id).toBe("external-session");
  // Legacy isolated turns have no durable cursor. A crash after exposing this result must
  // invalidate the transcript even if the worker never called complete().
  privateSession.usedTool("read_bot_operation", false);
  expect(botSession(input, options)).toMatchObject({ id: "", reason: "operation_read" });
  const claude = botSession(create(RunBotTurnSchema, { ...externalInput, provider: Provider.CLAUDE }), options);
  expect(claude.id).toBe("");
  expect(claude.home).not.toBe(external.home);
  expect(claude.workspace.path).toBe(external.workspace.path);
  expect((await claude.workspace.read("shared.txt")).toString()).toBe("external conversation");
  expect(privateSession.workspace.list().map((file) => file.name)).toEqual(["private.txt"]);
  expect(() => botSession(create(RunBotTurnSchema, { ...input, conversationId: "../private" }), options)).toThrow();
  const linkedId = crypto.randomUUID();
  symlinkSync(join(root, "bots", input.botId), join(root, "bots", input.botId, "conversations", linkedId));
  expect(() => botSession(create(RunBotTurnSchema, { ...input, conversationId: linkedId }), options)).toThrow();
});

test("shared bot inference follows the accepted transcript across sources while files and scoped tool results retain their source", () => {
  const options = { dataDir: tempDir("canopy-bot-shared-"), sourceHome: "", linkLogin: false };
  const botId = crypto.randomUUID();
  const channel = crypto.randomUUID();

  const historyTools = [
    "read_telegram_channel_history",
    "read_slack_channel_history",
    "read_messenger_history",
    "read_conversation_history",
    "read_bot_operation",
  ];

  const tools = ["start_thread", "memory_search", ...historyTools].map((name) => ({ name }));

  const open = (source: string, parentCursor: string, cursor: string, recalled = false) =>
    botSession(
      create(RunBotTurnSchema, {
        botId,
        turnId: crypto.randomUUID(),
        conversationId: source,
        provider: Provider.CODEX,
        instructions: source ? "Reply in the current channel" : "Answer the Canopy owner",
        tools: source ? tools : [...tools, { name: "update_settings" }],
        sharedSession: { configurationKey: "settings", parentCursor, cursor, sourceScopedContext: recalled },
      }),
      options,
    );

  const owner = open("", "initial", "owner");
  owner.workspace.write("draft.md", Buffer.from("owner draft"));
  owner.save("provider-session");
  owner.usedTool("start_thread", false);
  owner.complete();
  const external = open(channel, "owner", "external");
  expect(external.id).toBe("provider-session");
  expect(external.cwd).toBe(owner.cwd);
  expect(external.workspace.list()).toEqual([]);
  external.save(external.id);
  external.complete();
  expect(open("", "owner", "stale")).toMatchObject({ id: "", reason: "history_changed" });
  const recalled = open("", "external", "notes", true);
  expect(recalled.id).toBe("provider-session");
  recalled.save(recalled.id);
  recalled.complete();
  expect(open(channel, "notes", "another")).toMatchObject({ id: "", reason: "source_changed" });
  const ordinary = open("", "notes", "same-source");
  expect(ordinary.id).toBe("provider-session");
  ordinary.save(ordinary.id);
  expect(open("", "same-source", "interrupted")).toMatchObject({ id: "", reason: "incomplete_turn" });

  for (const history of historyTools) {
    const reader = open(channel, "initial", "passive-history");
    reader.save("history-reader");
    reader.usedTool(history, false);
    reader.complete();
    expect(open(channel, "passive-history", "after-change").id).toBe("");
  }
});

test("shared sessions keep unused connector changes and reject previously used or rebound tools", () => {
  const options = { dataDir: tempDir("canopy-bot-grants-"), sourceHome: "", linkLogin: false };
  const botId = crypto.randomUUID();
  const tool = { name: "search_notes", description: "Find notes" };

  const open = (
    change: string,
    parentCursor: string,
    cursor: string,
    accounts: Record<string, string>,
    tools: Record<string, string>,
    files = true,
  ) =>
    botSession(
      create(RunBotTurnSchema, {
        botId,
        turnId: crypto.randomUUID(),
        tools: Object.keys(tools).map((name) => (name === tool.name ? tool : { name, description: "Find files" })),
        files,
        sharedSession: {
          configurationKey: change,
          parentCursor,
          cursor,
          continuityKey: "same-project-and-settings",
          connectorFingerprints: accounts,
          connectorToolFingerprints: tools,
        },
      }),
      options,
    );

  const fingerprints = { search_notes: "notes/remote_search/schema" };
  const original = open("initial", "before", "one", { notes: "revision-one" }, fingerprints);
  original.save("native-session");
  original.complete();
  const removedUnused = open("removed", "one", "two", {}, {});
  expect(removedUnused.id).toBe("native-session");
  expect(removedUnused.permissionNotice).toContain("No longer available: search_notes.");
  removedUnused.save(removedUnused.id);
  removedUnused.complete();

  const restored = open("restored", "two", "three", { notes: "revision-one" }, fingerprints);
  expect(restored.id).toBe("native-session");
  expect(restored.permissionNotice).toContain("Now available: search_notes.");
  restored.save(restored.id);
  restored.usedTool(tool.name, false);
  restored.complete();

  const second = open(
    "second-account",
    "three",
    "four",
    { notes: "revision-one", drive: "revision-one" },
    { ...fingerprints, search_drive: "drive/remote_search/schema" },
  );

  expect(second.id).toBe("native-session");
  second.save(second.id);
  second.complete();

  const removedDrive = open("removed-drive", "four", "five", { notes: "revision-one" }, fingerprints);
  expect(removedDrive.id).toBe("native-session");
  expect(removedDrive.permissionNotice).toContain("No longer available: search_drive.");
  removedDrive.save(removedDrive.id);
  removedDrive.complete();

  expect(open("removed-again", "five", "six", {}, {}).id).toBe("");
  expect(open("rekeyed", "five", "six", { notes: "revision-two" }, fingerprints)).toMatchObject({
    id: "",
    reason: "configuration_changed",
  });
  expect(
    open("rebound", "five", "six", { notes: "revision-one", other: "revision-one" }, { search_notes: "other/schema" })
      .id,
  ).toBe("");

  const filesDisabled = open("files-disabled", "five", "six", { notes: "revision-one" }, fingerprints, false);
  expect(filesDisabled.id).toBe("");
  expect(filesDisabled.permissionNotice).toContain("File access is now disabled.");
});

test("resumed sessions retain only the operation states that entered the native transcript", () => {
  const options = { dataDir: tempDir("canopy-bot-operation-session-"), sourceHome: "", linkLogin: false };
  const botId = crypto.randomUUID();
  const original = { operation_id: crypto.randomUUID(), outcome: "accepted" };
  const later = { operation_id: crypto.randomUUID(), outcome: "parked" };

  const open = (parentCursor: string, cursor: string, operations: (typeof original)[]) =>
    botSession(
      create(RunBotTurnSchema, {
        botId,
        turnId: crypto.randomUUID(),
        historyJson: JSON.stringify([{ kind: "bot_operations", role: "tool", text: JSON.stringify(operations) }]),
        sharedSession: { configurationKey: "settings", parentCursor, cursor },
      }),
      options,
    );

  const first = open("", "one", [original]);
  first.save("native", false);
  first.complete();
  const resumed = open("one", "two", [later, original]);
  expect(resumed.id).toBe("native");
  resumed.save(resumed.id, true);
  resumed.complete();

  // The added record existed only in the candidate rebuild packet. Its withdrawal is safe.
  expect(open("two", "three", [original]).id).toBe("native");
  expect(open("two", "three", [{ ...original, outcome: "failed" }])).toMatchObject({
    id: "",
    reason: "operation_changed",
  });
});

test("external workspace retention skips live conversations and removes expired files", () => {
  const root = tempDir("canopy-bot-conversation-retention-");

  const input = create(RunBotTurnSchema, {
    botId: crypto.randomUUID(),
    turnId: crypto.randomUUID(),
    provider: Provider.CODEX,
    conversationId: crypto.randomUUID(),
  });

  const session = botSession(input, { dataDir: root, sourceHome: "", linkLogin: false });
  const release = session.workspace.hold();
  const future = Date.now() + BOT_RETENTION_MS + 1000;
  cleanupBotWorkspaces(root, future);
  expect(existsSync(session.workspace.path)).toBe(true);
  release();
  utimesSync(session.workspace.path, new Date(0), new Date(0));
  cleanupBotWorkspaces(root, future);
  expect(existsSync(session.workspace.path)).toBe(false);
});

test("worker restart rebuilds an uncertain native session, preserves applied notices and never replays input", async () => {
  const root = tempDir("canopy-bot-steer-restart-");

  const input = create(RunBotTurnSchema, {
    botId: crypto.randomUUID(),
    turnId: crypto.randomUUID(),
    provider: Provider.CODEX,
    conversationId: crypto.randomUUID(),
  });

  const options = { dataDir: root, sourceHome: "", linkLogin: false };
  const session = botSession(input, options);
  session.save("native-session");
  let runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.db")));

  const steering = new BotSteering(session, async (event) => {
    await runtime.runPromise(Journal.use((j) => j.append(input.botId, { ...event, turnId: input.turnId })));
  });

  let writes = 0;
  steering.ready(async () => {
    writes++;
  });
  const appliedId = crypto.randomUUID();
  const unknownId = crypto.randomUUID();

  try {
    expect(steering.submit(appliedId, "Known input")).toBe("queued");
    await steering.applied(appliedId);
    expect(steering.submit(appliedId, "Duplicate input")).toBe("delivered");
    expect(writes).toBe(1);
    expect(botSession(input, options).id).toBe("native-session");
    expect(steering.submit(unknownId, "Unknown native write")).toBe("queued");
    expect(botSession(input, options)).toMatchObject({ id: "", reason: "pending_input" });
    const before = await runtime.runPromise(Journal.use((j) => j.pending(new Map())));
    await runtime.dispose();
    // A new process has only the journal and cache. It does not recreate the transient sender or input queue.
    runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.db")));
    const after = await runtime.runPromise(Journal.use((j) => j.pending(new Map())));
    expect(after.map((event) => event.eventId)).toEqual(before.map((event) => event.eventId));
    expect(
      after.filter((event) => event.body.case === "notice" && event.body.value.code === "bot_steer_applied"),
    ).toHaveLength(1);
    expect(writes).toBe(2);
    expect(botSession(input, options)).toMatchObject({ id: "", reason: "pending_input" });
  } finally {
    await runtime.dispose();
  }
});
