import { rememberClaudeBoundary } from "./rewind-boundary.ts";
import { claudeSessionHome, isClaudeSessionHomeBound } from "./session-state.ts";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { getSessionMessages } from "@anthropic-ai/claude-agent-sdk";
import {
  AgentToolResultSchema,
  ForkSpecSchema,
  InteractionResponseSchema,
  PermissionMode,
  Provider,
  RewindThreadSchema,
  ThreadSpecSchema,
  TurnOutcome,
  UserInputSchema,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Effect, Layer } from "effect";
import { Journal } from "../../journal/index.ts";
import { resolveProfiles } from "../profiles.ts";
import { startFakeModel } from "../../import/fixtures/fake-model.ts";
import { ClaudeThreads } from "./threads.ts";
import { transcriptPath } from "./transcript.ts";
import { claudeSessionHomes } from "./session-home.ts";

const temp = tempDirs();
const profile = resolveProfiles([{ id: "native", kind: "native", providers: ["claude"] }])[0]!.resolved!;
const cwd = "/repo/project";

const spec = () =>
  create(ThreadSpecSchema, {
    threadId: crypto.randomUUID(),
    provider: Provider.CLAUDE,
    permissionMode: PermissionMode.READ_ONLY,
    cwd,
  });

function withRuntime<A, E>(
  root: string,
  home: string,
  program: Effect.Effect<A, E, ClaudeThreads | Journal>,
  platformHome = home,
) {
  return Effect.runPromise(
    program.pipe(
      Effect.provide(
        ClaudeThreads.layer({
          home,
          baseEnv: {},
          nativeTools: { nativeSubagents: false, nativeScheduling: false },
          profile: () => profile,
          runtimeOf: () => ({ home, platformHome }),
          publish: () => {},
          interact: async () => create(InteractionResponseSchema),
          callTool: async () => create(AgentToolResultSchema),
        }).pipe(Layer.provideMerge(Journal.layer(join(root, "journal.db")))),
      ),
    ),
  );
}

/** A real native transcript shape consumed by SDK forkSession, without invoking a model. */
function seed(home: string, sessionId: string) {
  const project = join(home, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(project, { recursive: true });
  const user = crypto.randomUUID();
  const answer = crypto.randomUUID();

  const entries = [
    {
      type: "user",
      uuid: user,
      parentUuid: null,
      message: { role: "user", content: "durable source memory" },
    },
    {
      type: "assistant",
      uuid: answer,
      parentUuid: user,
      message: {
        id: "msg_durable",
        role: "assistant",
        model: "claude-x",
        stop_reason: "end_turn",
        content: [{ type: "text", text: "remembered answer" }],
      },
    },
  ];

  const path = join(project, `${sessionId}.jsonl`);
  writeFileSync(
    path,
    entries.map((entry) => JSON.stringify({ ...entry, sessionId, cwd, isSidechain: false }) + "\n").join(""),
  );

  return { path, ref: answer };
}

test("first creation prepares the home before binding and a restart never recreates a missing bound home", async () => {
  const root = temp("canopy-claude-first-home-");
  const home = join(root, "not-created-yet");
  const thread = spec();
  await withRuntime(
    root,
    home,
    Effect.gen(function* () {
      const threads = yield* ClaudeThreads;
      const journal = yield* Journal;
      expect(yield* isClaudeSessionHomeBound(journal, home)).toBe(false);
      yield* threads.create(thread);
      expect(statSync(home).isDirectory()).toBe(true);
      expect(yield* isClaudeSessionHomeBound(journal, home)).toBe(true);
    }),
  );
  rmSync(home, { recursive: true });
  await expect(
    withRuntime(
      root,
      home,
      ClaudeThreads.use((threads) => threads.create(thread)),
    ),
  ).rejects.toThrow("session home is unavailable");
  expect(existsSync(home)).toBe(false);
});

test("fork and rewind retain the source home after policy changes and journal reopening", async () => {
  const root = temp("canopy-claude-binding-");
  const original = join(root, "original");
  const changed = join(root, "changed");
  mkdirSync(original);
  mkdirSync(changed);
  const source = spec();
  await withRuntime(
    root,
    original,
    ClaudeThreads.use((t) => t.create(source)),
  );
  source.providerThreadId = source.threadId;
  const transcript = seed(original, source.threadId);
  const before = readFileSync(transcript.path, "utf8");
  const child = spec();
  source.cwd = child.cwd = join(root, "new-worktree");
  mkdirSync(source.cwd);
  await withRuntime(
    root,
    changed,
    Effect.gen(function* () {
      const threads = yield* ClaudeThreads;
      const journal = yield* Journal;
      child.providerThreadId = yield* threads.create(
        child,
        create(ForkSpecSchema, {
          sourceThreadId: source.threadId,
          sourceProviderThreadId: source.providerThreadId,
          afterProviderTurnRef: transcript.ref,
        }),
      );
      expect(yield* claudeSessionHome(journal, child.threadId)).toBe(original);
      expect(readFileSync(transcriptPath(original, child.providerThreadId)!, "utf8")).toContain(
        "durable source memory",
      );
      expect(transcriptPath(changed, child.providerThreadId)).toBeUndefined();

      const fresh = spec();
      yield* threads.create(fresh);
      expect(yield* claudeSessionHome(journal, fresh.threadId)).toBe(changed);
    }),
  );
  await withRuntime(
    root,
    changed,
    Effect.gen(function* () {
      const threads = yield* ClaudeThreads;

      const result = yield* threads.rewind(
        create(RewindThreadSchema, {
          thread: source,
          sourceProviderThreadId: source.providerThreadId,
          afterProviderTurnRef: transcript.ref,
        }),
      );

      expect(readFileSync(transcriptPath(original, result.providerThreadId ?? "")!, "utf8")).toContain(
        "remembered answer",
      );
      expect(transcriptPath(changed, result.providerThreadId ?? "")).toBeUndefined();
      const journal = yield* Journal;
      expect(yield* claudeSessionHome(journal, child.threadId)).toBe(original);
    }),
  );
  expect(readFileSync(transcript.path, "utf8")).toBe(before);
});

test("an unbound legacy source can be forked from its private home without binding the source", async () => {
  const root = temp("canopy-claude-legacy-home-");
  const original = join(root, "private");
  const shared = join(root, "shared");
  mkdirSync(original);
  mkdirSync(shared);
  const source = spec();
  source.providerThreadId = source.threadId;
  const transcript = seed(original, source.providerThreadId);
  await withRuntime(
    root,
    shared,
    Effect.gen(function* () {
      const threads = yield* ClaudeThreads;
      const journal = yield* Journal;
      const child = spec();

      const sessionId = yield* threads.create(
        child,
        create(ForkSpecSchema, {
          sourceThreadId: source.threadId,
          sourceProviderThreadId: source.providerThreadId,
          afterProviderTurnRef: transcript.ref,
        }),
      );

      expect(yield* claudeSessionHome(journal, source.threadId)).toBeUndefined();
      expect(yield* claudeSessionHome(journal, child.threadId)).toBe(original);
      expect(readFileSync(transcriptPath(original, sessionId)!, "utf8")).toContain("durable source memory");
      yield* threads.rewind(
        create(RewindThreadSchema, {
          thread: source,
          sourceProviderThreadId: source.providerThreadId,
          afterProviderTurnRef: transcript.ref,
        }),
      );
      expect(yield* claudeSessionHome(journal, source.threadId)).toBe(original);
    }),
    original,
  );
});

test("missing bound home and deleted history fail before a turn can start with blank history", async () => {
  const root = temp("canopy-claude-missing-home-");
  const original = join(root, "original");
  const changed = join(root, "changed");
  mkdirSync(original);
  mkdirSync(changed);
  const thread = spec();
  await withRuntime(
    root,
    original,
    Effect.gen(function* () {
      const threads = yield* ClaudeThreads;
      const journal = yield* Journal;
      yield* threads.create(thread);
      const transcript = seed(original, thread.threadId);
      yield* journal.append(thread.threadId, { turnId: "first", body: { case: "turnStarted", value: {} } });
      yield* journal.noteHarness(thread.threadId, "first", {
        harness: "claude",
        transcript: original,
        sessionId: thread.threadId,
        offset: 0,
        providerTurn: "",
      });

      const end = yield* journal.append(thread.threadId, {
        turnId: "first",
        body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } },
      });

      yield* journal.ack(thread.threadId, end.journalSeq);
      rmSync(transcript.path);
    }),
  );

  const start = () =>
    withRuntime(
      root,
      changed,
      ClaudeThreads.use((threads) =>
        threads.startTurn(thread, crypto.randomUUID(), create(UserInputSchema, { text: "recall history" })),
      ),
    );

  await expect(start()).rejects.toThrow("session history is unavailable");
  rmSync(original, { recursive: true });
  await expect(start()).rejects.toThrow("session home is unavailable");
  expect(transcriptPath(changed, thread.threadId)).toBeUndefined();
});

test("a legacy used session without a transcript fails, while explicit empty rewind survives restart", async () => {
  const root = temp("canopy-claude-empty-rewind-");
  const home = join(root, "home");
  mkdirSync(home);
  const thread = spec();
  await withRuntime(
    root,
    home,
    Effect.gen(function* () {
      const journal = yield* Journal;
      // A completed turn from before home bindings existed, with its outbox already ACKed.
      yield* journal.append(thread.threadId, { turnId: "legacy", body: { case: "turnStarted", value: {} } });

      const end = yield* journal.append(thread.threadId, {
        turnId: "legacy",
        body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } },
      });

      yield* journal.ack(thread.threadId, end.journalSeq);
    }),
  );
  await expect(
    withRuntime(
      root,
      home,
      ClaudeThreads.use((threads) =>
        threads.startTurn(thread, crypto.randomUUID(), create(UserInputSchema, { text: "recall" })),
      ),
    ),
  ).rejects.toThrow("session history is unavailable");

  const empty = await withRuntime(
    root,
    home,
    ClaudeThreads.use((threads) => threads.rewind(create(RewindThreadSchema, { thread, empty: true }))),
  );

  thread.providerThreadId = empty.providerThreadId ?? "";
  const previous = process.env["CLAUDE_CONFIG_DIR"];
  process.env["CLAUDE_CONFIG_DIR"] = home;

  try {
    await withRuntime(
      root,
      home,
      Journal.use((journal) =>
        Effect.promise(async () => {
          const resume = await claudeSessionHomes(journal).resume(
            thread,
            home,
            async (sessionId) => (await getSessionMessages(sessionId)).length > 0,
          );

          expect(resume).toBe(false);
          expect(await Effect.runPromise(journal.hasSettledTurn(thread.threadId))).toBe(true);
        }),
      ),
    );
  } finally {
    if (previous === undefined) delete process.env["CLAUDE_CONFIG_DIR"];
    else process.env["CLAUDE_CONFIG_DIR"] = previous;
  }
});

test("a switched Claude profile owns a separate resumable transcript and refuses secret history in a shared home", async () => {
  const root = temp("canopy-claude-switch-");
  const source = join(root, "source");
  const target = join(root, "target");
  const thread = spec();
  await withRuntime(
    root,
    source,
    Effect.gen(function* () {
      const j = yield* Journal;
      const threads = yield* ClaudeThreads;
      thread.providerThreadId = yield* threads.create(thread);
      const { ref } = seed(source, thread.providerThreadId);
      yield* j.append(thread.threadId, { turnId: "first", body: { case: "turnStarted", value: {} } });
      yield* j.noteHarness(thread.threadId, "first", {
        harness: "claude",
        sessionId: thread.providerThreadId,
        transcript: source,
        offset: 0,
        providerTurn: "",
      });
      yield* j.append(thread.threadId, {
        turnId: "first",
        body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED, providerTurnRef: ref } },
      });
    }),
  );

  const prepared = await withRuntime(
    root,
    target,
    ClaudeThreads.use((t) => t.prepareProvider(thread, thread.providerThreadId)),
  );

  expect(prepared.resumed).toBe(true);
  expect(prepared.providerThreadId).not.toBe(thread.providerThreadId);
  const path = transcriptPath(target, prepared.providerThreadId);
  expect(path && readFileSync(path, "utf8")).toContain("remembered answer");
  await withRuntime(
    root,
    target,
    Effect.gen(function* () {
      const j = yield* Journal;
      expect(yield* claudeSessionHome(j, thread.threadId, prepared.providerThreadId)).toBe(target);
      expect(yield* claudeSessionHome(j, thread.threadId, thread.providerThreadId)).toBe(source);
      yield* j.append(thread.threadId, { turnId: "protected", body: { case: "turnStarted", value: {} } });
      yield* j.noteHarness(thread.threadId, "protected", {
        harness: "claude",
        sessionId: prepared.providerThreadId,
        transcript: target,
        offset: 0,
        providerTurn: "",
      });
      expect(yield* j.markProjectSecretTurn(thread.threadId, "protected")).toBe(true);
      const refused = yield* (yield* ClaudeThreads).prepareProvider(thread, prepared.providerThreadId);
      expect(refused.resumed).toBe(false);
      expect(refused.providerThreadId).not.toBe(prepared.providerThreadId);
    }),
  );
});

test.skipIf(!Bun.which("claude"))(
  "a Claude switch and cold restart send the prior task to the target endpoint and append there",
  async () => {
    const root = temp("canopy-claude-switch-account-");
    const workspace = join(root, "workspace");
    mkdirSync(workspace);
    const first = startFakeModel();
    const second = startFakeModel();
    const thread = { ...spec(), cwd: workspace, model: "claude-sonnet-4-5" };

    const ask = async (id: string, url: string, message: string, prepare = false) => {
      const home = join(root, id);
      const env = { HOME: root, PATH: process.env["PATH"], TMPDIR: root };

      const profile = resolveProfiles([
        { id, kind: "cliproxyapi", baseUrl: url, apiKey: "fixture", providers: ["claude"] },
      ]).find((p) => p.config.id === id)!.resolved!;

      const ended = Promise.withResolvers<TurnOutcome>();

      const program = Effect.gen(function* () {
        const t = yield* ClaudeThreads;

        if (prepare) {
          const result = yield* t.prepareProvider(thread, thread.providerThreadId);
          expect(result.resumed).toBe(true);
          thread.providerThreadId = result.providerThreadId;
        } else if (!thread.providerThreadId) thread.providerThreadId = yield* t.create(thread);
        yield* t.startTurn(thread, crypto.randomUUID(), create(UserInputSchema, { text: message }), {
          model: thread.model,
          effort: "",
          priorContext: prepare ? "FIXTURE_INTERVENING_REPLY" : "",
        });
        expect(yield* Effect.promise(() => ended.promise).pipe(Effect.timeout("20 seconds"))).toBe(
          TurnOutcome.COMPLETED,
        );
        yield* t.unload(thread.threadId);
      });

      thread.providerProfileId = id;
      await Effect.runPromise(
        program.pipe(
          Effect.provide(
            ClaudeThreads.layer({
              home,
              profile: () => profile,
              baseEnv: env,
              executable: Bun.which("claude")!,
              nativeTools: { nativeSubagents: false, nativeScheduling: false },
              publish: (event) => {
                if (event.body.case === "turnFinished") ended.resolve(event.body.value.outcome);
              },
              interact: async () => create(InteractionResponseSchema, { allow: false }),
              callTool: async () => create(AgentToolResultSchema, { isError: true }),
            }).pipe(Layer.provide(Journal.layer(join(root, "journal.db")))),
          ),
        ),
      );
    };

    try {
      await ask("source", first.url, "FIXTURE_ORIGINAL");
      const sourceId = thread.providerThreadId;
      const requests = first.requests.length;
      await ask("target", second.url, "FIXTURE_TARGET", true);
      await ask("target", second.url, "FIXTURE_RESTARTED");
      const actual = second.requests.find((r) => r.includes("FIXTURE_RESTARTED"));
      expect(actual).toContain("FIXTURE_ANSWER FIXTURE_ORIGINAL");
      expect(actual).toContain("FIXTURE_ANSWER FIXTURE_TARGET");
      expect(actual).toContain("FIXTURE_INTERVENING_REPLY");
      expect(first.requests).toHaveLength(requests);
      expect(readFileSync(transcriptPath(join(root, "source"), sourceId)!, "utf8")).not.toContain("FIXTURE_TARGET");
      expect(readFileSync(transcriptPath(join(root, "target"), thread.providerThreadId)!, "utf8")).toContain(
        "FIXTURE_RESTARTED",
      );
    } finally {
      await first.stop();
      await second.stop();
    }
  },
  60_000,
);

test("Claude forks before a stopped input whether or not the SDK recorded it", async () => {
  const root = temp("canopy-claude-stop-edit-");
  const home = join(root, "source");
  const thread = spec();
  thread.providerThreadId = thread.threadId;
  const { path, ref } = seed(home, thread.threadId);
  const target = crypto.randomUUID();

  const stopped = create(RewindThreadSchema, {
    thread,
    sourceProviderThreadId: thread.providerThreadId,
    checkpointId: target,
    beforeProviderTurnRef: target,
    cancelledTurnIds: [target],
  });

  const edit = () =>
    withRuntime(
      root,
      home,
      ClaudeThreads.use((threads) => threads.rewind(stopped)),
    );

  // A transcript without the target alone cannot prove where to cut.
  await expect(edit()).rejects.toThrow("rewind point is unavailable");

  await withRuntime(
    root,
    home,
    Journal.use((journal) =>
      rememberClaudeBoundary(
        journal,
        thread.threadId,
        thread.providerThreadId,
        target,
        { root: home, path },
        statSync(path).size,
      ),
    ),
  );
  const prefix = readFileSync(path, "utf8");
  const early = await edit();
  expect(readFileSync(transcriptPath(home, early.providerThreadId!)!, "utf8")).toContain("remembered answer");

  const input = {
    type: "user",
    uuid: target,
    parentUuid: ref,
    sessionId: thread.providerThreadId,
    cwd,
    isSidechain: false,
    message: { role: "user", content: "add a photo" },
  };

  const unexpected = crypto.randomUUID();
  const changed = prefix + JSON.stringify({ ...input, uuid: unexpected }) + "\n";
  writeFileSync(path, changed);
  await expect(edit()).rejects.toThrow("rewind point is unavailable");
  writeFileSync(path, changed + JSON.stringify({ ...input, parentUuid: unexpected }) + "\n");
  await expect(edit()).rejects.toThrow("rewind point is unavailable");
  const recorded = prefix + JSON.stringify(input) + "\n";
  writeFileSync(path, recorded);

  const late = await edit();
  const kept = readFileSync(transcriptPath(home, late.providerThreadId!)!, "utf8");
  expect(kept).toContain("durable source memory");
  expect(kept).toContain("remembered answer");
  expect(kept).not.toContain("add a photo");
  expect(readFileSync(path, "utf8")).toBe(recorded);
});
