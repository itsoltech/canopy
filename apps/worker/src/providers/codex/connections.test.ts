import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AgentToolResultSchema,
  ForkSpecSchema,
  InteractionResponseSchema,
  PermissionMode,
  Provider,
  ThreadSpecSchema,
  TurnOutcome,
  UserInputSchema,
  type ThreadEvent,
  type ThreadSpec,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Effect, Layer } from "effect";
import { bindProjectSecretFilter } from "../../runtime/project-secret-guard.ts";
import { Journal } from "../../journal/index.ts";
import { startFakeModel } from "../../import/fixtures/fake-model.ts";
import { resolveProfiles, type ResolvedProfile } from "../profiles.ts";
import { codexAppServerLaunch } from "./launch.ts";
import { CodexThreads } from "./threads.ts";

const temp = tempDirs();
const codex = Bun.which("codex");

/** Real app-server, fake inference: no device homes, credentials or external model calls. */
function fixture() {
  const root = temp("canopy-codex-connections-");
  const home = join(root, "codex");
  const device = join(root, "cli");
  const cwd = join(root, "project");
  mkdirSync(cwd);
  const first = startFakeModel();
  const second = startFakeModel();

  for (const [dir, model] of [
    [home, first],
    [device, second],
  ] as const) {
    mkdirSync(dir);
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "fixture" }));
    writeFileSync(join(dir, "config.toml"), `openai_base_url = ${JSON.stringify(`${model.url}/v1`)}\n`);
  }

  const env = {
    PATH: process.env["PATH"] ?? "",
    HOME: root,
    TMPDIR: process.env["TMPDIR"] ?? root,
  };

  const profile = (id: string, baseUrl?: string) =>
    resolveProfiles([
      baseUrl
        ? { id, kind: "cliproxyapi", baseUrl, apiKey: "fixture", providers: ["codex"] }
        : { id, kind: "native", providers: ["codex"] },
    ]).find((entry) => entry.config.id === id)!.resolved!;

  const spec = create(ThreadSpecSchema, {
    threadId: crypto.randomUUID(),
    provider: Provider.CODEX,
    providerProfileId: "native",
    cwd,
    model: "gpt-6.1-sol",
    permissionMode: PermissionMode.READ_ONLY,
  });

  const ask = async (
    connection: ResolvedProfile,
    previous: ThreadSpec,
    text: string,
    options: {
      direct?: boolean;
      unload?: boolean;
      imported?: boolean;
      home?: string;
      prepare?: "native" | "fresh";
      context?: string;
      journal?: string;
      move?: { cwd: string; text: string };
      browserLoginFollowUp?: string;
      fork?: ThreadSpec;
    } = {},
  ) => {
    const events: ThreadEvent[] = [];
    const current = { ...previous, providerProfileId: connection.id };
    let browserLoginRecorded = false;

    const layer = CodexThreads.layer({
      launch: codexAppServerLaunch(
        [connection],
        env,
        codex!,
        undefined,
        options.direct ? { cliHome: device, privateHome: home } : (options.home ?? home),
        {},
        options.direct
          ? ["-c", `sqlite_home=${JSON.stringify(home)}`, "-c", "features.background_paginated_rollout_migration=false"]
          : [],
      ),
      ...(options.direct && { previousPrivateHome: home }),
      ...(options.imported && {
        importedResumePath: () => {
          throw new Error("Use the private imported copy.");
        },
      }),
      clientVersion: "test",
      profile: () => connection,
      publish: (event) => events.push(event),
      ...(options.browserLoginFollowUp && {
        recordEvent: (journal, threadId, init) =>
          Effect.gen(function* () {
            const event = yield* journal.append(threadId, init);

            if (event.body.case === "turnStarted" && !events.some((seen) => seen.body.case === "turnStarted"))
              browserLoginRecorded = yield* journal.markProjectSecretTurn(threadId, event.turnId, true);

            return event;
          }),
      }),
      interact: async () => create(InteractionResponseSchema, { allow: false }),
      callTool: async () => create(AgentToolResultSchema, { isError: true }),
    }).pipe(Layer.provide(Journal.layer(join(root, options.journal ?? "journal.db"))));

    return Effect.runPromise(
      Effect.gen(function* () {
        const threads = yield* CodexThreads;
        const prepared = options.prepare && (yield* threads.prepareProvider(current, current.providerThreadId));

        if (prepared) {
          expect(prepared.resumed).toBe(options.prepare === "native");
          expect(events.some((event) => event.body.case === "threadReady")).toBe(false);
        }

        if (options.fork) {
          const providerThreadId = yield* threads.create(
            current,
            create(ForkSpecSchema, {
              sourceThreadId: options.fork.threadId,
              sourceProviderThreadId: options.fork.providerThreadId,
              afterProviderTurnRef: "unused-native-point",
              priorContext: text,
            }),
          );

          return { ...current, providerThreadId };
        }

        const providerThreadId =
          prepared?.providerThreadId || current.providerThreadId || (yield* threads.create(current));

        for (const next of [
          { cwd: current.cwd, text },
          ...(options.move ? [options.move] : []),
          ...(options.browserLoginFollowUp ? [{ cwd: current.cwd, text: options.browserLoginFollowUp }] : []),
        ]) {
          const turnId = crypto.randomUUID();
          current.cwd = next.cwd;
          yield* threads.startTurn(
            { ...current, providerThreadId },
            turnId,
            create(UserInputSchema, { text: next.text }),
            options.context ? { model: current.model, effort: "", priorContext: options.context } : undefined,
          );

          const finished = yield* Effect.gen(function* () {
            for (;;) {
              const done = events.find((event) => event.turnId === turnId && event.body.case === "turnFinished");

              if (done) return done;
              yield* Effect.sleep("20 millis");
            }
          }).pipe(Effect.timeout("15 seconds"));

          expect(
            finished.body.case === "turnFinished" && {
              outcome: finished.body.value.outcome,
              reason: finished.body.value.reason,
            },
          ).toEqual({ outcome: TurnOutcome.COMPLETED, reason: "" });
        }

        expect(
          events.some((event) => event.body.case === "threadReady" && event.body.value.replacesProviderThreadId),
        ).toBe(false);

        if (options.browserLoginFollowUp) expect(browserLoginRecorded).toBe(true);

        if (options.unload) yield* threads.unload(current.threadId);

        return { ...current, providerThreadId };
      }).pipe(Effect.provide(layer)),
    );
  };

  const markSecret = (sessionId: string, browserOnly = false) =>
    Effect.runPromise(
      Journal.use((j) =>
        Effect.gen(function* () {
          // Another Canopy reference to the same native session protects it for all profiles.
          const alias = crypto.randomUUID();
          const turn = crypto.randomUUID();
          yield* j.append(alias, { turnId: turn, body: { case: "turnStarted", value: {} } });
          yield* j.noteHarness(alias, turn, {
            harness: "codex",
            sessionId,
            transcript: "fixture",
            offset: 0,
            providerTurn: "",
          });
          expect(yield* j.markProjectSecretTurn(alias, turn, browserOnly)).toBe(true);
        }),
      ).pipe(Effect.provide(Journal.layer(join(root, "journal.db")))),
    );

  return { profile, spec, ask, first, second, device, home, markSecret };
}

for (const mode of ["native", "proxy"]) {
  test.skipIf(!codex)(
    `Codex preserves earlier decisions across two browser logins and restart (${mode})`,
    async () => {
      const { profile, spec, ask, first, second, home } = fixture();
      const connection = mode === "native" ? profile("native") : profile("proxy", first.url);

      try {
        const before = await ask(connection, spec, "FIXTURE_TRIP_DRAFT");

        const session = await ask(connection, before, "FIXTURE_BROWSER_LOGIN", {
          browserLoginFollowUp: "FIXTURE_WARM_FOLLOW_UP",
          unload: true,
        });

        expect(first.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_TRIP_DRAFT");
        expect(first.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_BROWSER_LOGIN");

        const after = await ask(connection, session, "FIXTURE_CANCEL_TRIP");
        expect(first.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_TRIP_DRAFT");
        expect(first.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_BROWSER_LOGIN");
        expect(first.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_WARM_FOLLOW_UP");

        const invoice = await ask(connection, after, "FIXTURE_INVOICE_LOGIN", {
          browserLoginFollowUp: "FIXTURE_CHECK_INVOICE",
          unload: true,
        });

        expect(first.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_CANCEL_TRIP");

        await ask(connection, invoice, "FIXTURE_RETURN_TO_TRIP", { unload: true });
        const history = first.requests.at(-1)!;
        const draft = history.indexOf("FIXTURE_ANSWER FIXTURE_TRIP_DRAFT");
        const cancelled = history.indexOf("FIXTURE_ANSWER FIXTURE_CANCEL_TRIP");
        expect(draft).toBeGreaterThanOrEqual(0);
        expect(cancelled).toBeGreaterThan(draft);
        expect(history.indexOf("FIXTURE_ANSWER FIXTURE_INVOICE_LOGIN")).toBeGreaterThan(cancelled);
        expect(history).toContain("FIXTURE_ANSWER FIXTURE_CHECK_INVOICE");

        // Check the original native session on disk independently of the ID passed to startTurn.
        const files = new Bun.Glob(`**/rollout-*-${before.providerThreadId}.jsonl`);
        const paths = Array.from(files.scanSync({ cwd: home, absolute: true }));
        expect(paths).toHaveLength(1);
        const transcript = await Bun.file(paths[0]!).text();
        expect(transcript).toContain("FIXTURE_ANSWER FIXTURE_TRIP_DRAFT");
        expect(transcript).toContain("FIXTURE_ANSWER FIXTURE_CANCEL_TRIP");
        expect(transcript).toContain("FIXTURE_ANSWER FIXTURE_CHECK_INVOICE");
        expect(transcript).toContain("FIXTURE_ANSWER FIXTURE_RETURN_TO_TRIP");
      } finally {
        await Promise.all([first.stop(), second.stop()]);
      }
    },
    60_000,
  );
}

for (const kind of ["file", "browser"] as const)
  test.skipIf(!codex)(
    `Codex forks after a project ${kind} grant and keeps the safe prefix across restart before the first turn`,
    async () => {
      const { profile, spec, ask, first, second, markSecret } = fixture();
      const native = profile("native");
      const synthetic = crypto.randomUUID();

      const unbind = bindProjectSecretFilter(spec.threadId, {
        values: () => [synthetic],
        retains: () => false,
        fence: () => {},
      });

      try {
        const original = await ask(native, spec, "FIXTURE_NATIVE_ONLY");
        await markSecret(original.providerThreadId, kind === "browser");
        const prefix = JSON.stringify({ role: "user", text: `FIXTURE_PUBLIC_PREFIX ${synthetic}` });
        const child = await ask(native, { ...spec, threadId: crypto.randomUUID() }, prefix, { fork: original });
        expect(child.providerThreadId).not.toBe(original.providerThreadId);
        expect(first.requests).toHaveLength(1);
        await ask(native, child, "FIXTURE_CHILD");
        const request = first.requests.at(-1)!;
        expect(request).toContain("FIXTURE_PUBLIC_PREFIX [REDACTED]");
        expect(request.includes(synthetic)).toBe(false);
        expect(request).not.toContain("FIXTURE_NATIVE_ONLY");
        expect(request).toContain("FIXTURE_CHILD");
      } finally {
        unbind();
        await Promise.all([first.stop(), second.stop()]);
      }
    },
    60_000,
  );

test.skipIf(!codex)(
  "Codex continues a file-marked session when native subagents rule out the secret relay",
  async () => {
    const { profile, spec, ask, first, second, markSecret } = fixture();
    const native = profile("native");

    try {
      const original = await ask(native, spec, "FIXTURE_BEFORE_FILE");
      await markSecret(original.providerThreadId);
      const resumed = await ask(native, { ...original, nativeSubagents: true }, "FIXTURE_WITHOUT_RELAY");
      expect(resumed.providerThreadId).toBe(original.providerThreadId);
      expect(first.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_BEFORE_FILE");
      expect(first.requests.at(-1)).toContain("FIXTURE_WITHOUT_RELAY");
    } finally {
      await Promise.all([first.stop(), second.stop()]);
    }
  },
  60_000,
);

test.skipIf(!codex)(
  "Codex keeps full history when resuming across device login and proxy connections",
  async () => {
    const { profile, spec, ask, first, second } = fixture();

    try {
      const initial = await ask(profile("native"), spec, "Remember FIXTURE_CONNECTION_HISTORY");
      const proxy = await ask(profile("native", first.url), initial, "Cześć FIXTURE_PROXY");
      const changedProxy = await ask(profile("native", second.url), proxy, "Cześć FIXTURE_OTHER_PROXY");

      const changedProfile = await ask(profile("another", second.url), changedProxy, "Cześć FIXTURE_PROFILE");

      const native = await ask(profile("native"), changedProfile, "Cześć FIXTURE_BACK");
      expect(native.providerThreadId).toBe(initial.providerThreadId);
      expect(second.requests.at(-1)).toContain("FIXTURE_CONNECTION_HISTORY");
      expect(second.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_PROXY");
      expect(first.requests.at(-1)).toContain("FIXTURE_OTHER_PROXY");
      expect(first.requests.at(-1)).toContain("FIXTURE_PROFILE");
    } finally {
      await first.stop();
      await second.stop();
    }
  },
  60_000,
);

test.skipIf(!codex)(
  "direct CLI login resumes archived private history, unloads it and keeps it usable with a private connection",
  async () => {
    const { profile, spec, ask, first, second, device } = fixture();
    const native = profile("native");

    try {
      const original = await ask(native, spec, "FIXTURE_PRIVATE", { unload: true });
      await ask(native, original, "FIXTURE_DIRECT", { direct: true, unload: true });
      expect(second.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_PRIVATE");
      await ask(native, original, "FIXTURE_BACK");
      expect(first.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_DIRECT");

      const created = await ask(native, { ...spec, threadId: crypto.randomUUID() }, "FIXTURE_CLI", {
        direct: true,
        unload: true,
      });

      const archived = join(device, "archived_sessions");
      const names = readdirSync(archived);
      expect(names.some((name) => name.includes(created.providerThreadId))).toBe(true);
      await expect(ask(native, created, "FIXTURE_IMPORT", { direct: true, imported: true })).rejects.toThrow(
        "Use the private imported copy.",
      );
      expect(readdirSync(archived)).toEqual(names);
      await expect(ask(native, created, "FIXTURE_BLOCK")).rejects.toThrow("Select the CLI home");
      await ask(native, created, "FIXTURE_CLI_AGAIN", { direct: true });
      expect(second.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_CLI");
    } finally {
      await first.stop();
      await second.stop();
    }
  },
  60_000,
);

test.skipIf(!codex)(
  "cold resume binds an existing CLI rollout when the worker journal has no home for it",
  async () => {
    const { profile, spec, ask, first, second, device, home } = fixture();
    const native = profile("native");
    const journal = "restored-worker.db";

    try {
      const created = await ask(native, spec, "FIXTURE_BEFORE_RESTART", { direct: true, unload: true });
      const archived = join(device, "archived_sessions");
      const name = readdirSync(archived).find((entry) => entry.includes(created.providerThreadId))!;
      const duplicate = join(home, "archived_sessions", name);
      mkdirSync(join(home, "archived_sessions"), { recursive: true });
      copyFileSync(join(archived, name), duplicate);
      await expect(ask(native, created, "FIXTURE_DUPLICATE", { direct: true, journal })).rejects.toThrow(
        "Both Codex session homes contain this rollout",
      );
      unlinkSync(duplicate);

      const resumed = await ask(native, created, "FIXTURE_AFTER_RESTART", { direct: true, journal });
      expect(resumed.providerThreadId).toBe(created.providerThreadId);
      expect(second.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_BEFORE_RESTART");
      await expect(ask(native, resumed, "FIXTURE_WRONG_HOME", { journal })).rejects.toThrow("Select the CLI home");
    } finally {
      await first.stop();
      await second.stop();
    }
  },
  60_000,
);

test.skipIf(!codex)(
  "Codex changes a warm session's workspace and resumes its history there after a restart",
  async () => {
    const { profile, spec, ask, first, second } = fixture();
    const cwd = join(spec.cwd, "..", "new-worktree");
    mkdirSync(cwd);
    spec.enableAgentBus = true;
    spec.enableWorktreeSwitch = true;
    spec.permissionMode = PermissionMode.FULL_AUTO;

    try {
      const moved = await ask(profile("native"), spec, "FIXTURE_ORIGINAL", {
        move: { cwd, text: "FIXTURE_MOVED" },
      });

      const resumed = await ask(profile("native"), moved, "FIXTURE_RESTARTED");
      expect(resumed.providerThreadId).toBe(moved.providerThreadId);
      const movedRequest = first.requests.find((request) => request.includes("FIXTURE_MOVED"));
      expect(movedRequest).toContain("FIXTURE_ANSWER FIXTURE_ORIGINAL");
      expect(movedRequest).toContain(cwd);
      expect(first.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_MOVED");
    } finally {
      await Promise.all([first.stop(), second.stop()]);
    }
  },
  60_000,
);

test.skipIf(!codex)(
  "a target Codex profile adopts only the recorded rollout across homes and resumes its copy after restart",
  async () => {
    const { profile, spec, ask, first, second, device } = fixture();

    try {
      const initial = await ask(profile("native"), spec, "Remember FIXTURE_SWITCH_FROM", { unload: true });
      const count = first.requests.length;
      const target = profile("another", second.url);

      const switched = await ask(target, initial, "FIXTURE_SWITCH_TO", {
        home: device,
        prepare: "native",
        context: "FIXTURE_OTHER_PROVIDER",
      });

      expect(switched.providerThreadId).not.toBe(initial.providerThreadId);
      expect(second.requests.at(-1)).toContain("FIXTURE_SWITCH_FROM");
      expect(second.requests.at(-1)).toContain("FIXTURE_OTHER_PROVIDER");
      await ask(target, switched, "FIXTURE_RESTART", { home: device });
      expect(second.requests.at(-1)).toContain("FIXTURE_SWITCH_TO");
      expect(first.requests).toHaveLength(count);
    } finally {
      await first.stop();
      await second.stop();
    }
  },
  60_000,
);

test.skipIf(!codex)(
  "two Codex accounts sharing a home resume the approved session and start fresh for a protected native ID",
  async () => {
    const { profile, spec, ask, first, second, home, markSecret } = fixture();

    try {
      const original = await ask(profile("source"), spec, "FIXTURE_SHARED_ORIGINAL", { unload: true });
      const count = first.requests.length;
      writeFileSync(join(home, "config.toml"), `openai_base_url = ${JSON.stringify(second.url + "/v1")}\n`);
      const target = profile("target");
      const switched = await ask(target, original, "FIXTURE_SHARED_TARGET", { prepare: "native" });
      expect(switched.providerThreadId).toBe(original.providerThreadId);
      expect(second.requests.at(-1)).toContain("FIXTURE_ANSWER FIXTURE_SHARED_ORIGINAL");
      await markSecret(switched.providerThreadId);
      const fresh = await ask(target, switched, "FIXTURE_FRESH", { prepare: "fresh" });
      expect(fresh.providerThreadId).not.toBe(switched.providerThreadId);
      expect(second.requests.at(-1)).not.toContain("FIXTURE_SHARED_ORIGINAL");
      expect(first.requests).toHaveLength(count);
    } finally {
      await first.stop();
      await second.stop();
    }
  },
  60_000,
);
