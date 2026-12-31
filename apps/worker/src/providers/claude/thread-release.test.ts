import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AgentToolResultSchema,
  InteractionResponseSchema,
  ThreadSpecSchema,
  UserInputSchema,
  type ThreadEvent,
  type ThreadSpec,
} from "@canopy/contracts";
import { tempDirs, waitForProcessStopped } from "@canopy/testing";
import { Layer, ManagedRuntime } from "effect";
import { Journal } from "../../journal/index.ts";
import { resolveProfiles } from "../profiles.ts";
import { ClaudeThreads } from "./threads.ts";
import { probeRecords, inputRecords } from "../../../../../tests/integration/fixtures/instance-probe.ts";

const temporary = tempDirs();

const until = async (check: () => boolean) => {
  for (let i = 0; i < 500; i++) {
    if (check()) return;
    await Bun.sleep(10);
  }

  throw new Error("Fixture did not reach the expected state");
};

const PHASE_PROMPT = {
  active: "HOLD:archived",
  background: "CONNECTOR_BACKGROUND",
  admission: "HOLD:admission",
} as const;

const createRuntime = (root: string, trace: string, events: ThreadEvent[]) => {
  const home = join(root, "home");
  mkdirSync(home);
  const profile = resolveProfiles([{ id: "native", kind: "native", providers: ["claude"] }])[0]!.resolved!;

  return ManagedRuntime.make(
    ClaudeThreads.layer({
      home,
      executable: resolve(import.meta.dir, "../../../../../tests/integration/fixtures/instance-claude.ts"),
      baseEnv: { PATH: process.env["PATH"], INSTANCE_TRACE: trace },
      nativeTools: { nativeSubagents: false, nativeScheduling: false },
      profile: () => profile,
      publish: (event) => events.push(event),
      interact: async () => create(InteractionResponseSchema),
      callTool: async () => create(AgentToolResultSchema),
    }).pipe(Layer.provideMerge(Journal.layer(join(root, "journal.db")))),
  );
};

describe("Claude thread unload", () => {
  let root = "";
  let trace = "";
  let events: ThreadEvent[] = [];
  let runtime: ReturnType<typeof createRuntime>;
  let threads: ClaudeThreads["Service"];
  let sibling: ThreadSpec;
  let siblingPid = 0;

  beforeAll(async () => {
    root = temporary("canopy-claude-release-");
    trace = join(root, "trace.jsonl");
    events = [];
    runtime = createRuntime(root, trace, events);

    threads = await runtime.runPromise(ClaudeThreads);
    sibling = create(ThreadSpecSchema, { threadId: crypto.randomUUID(), cwd: root, enableAgentBus: true });
    sibling.providerThreadId = await runtime.runPromise(threads.create(sibling));
    await runtime.runPromise(
      threads.startTurn(sibling, crypto.randomUUID(), create(UserInputSchema, { text: "HOLD:sibling" })),
    );
    await until(() => probeRecords(trace).some((record) => record.session === sibling.providerThreadId));
    siblingPid = probeRecords(trace).find((record) => record.session === sibling.providerThreadId)!.pid;
  });

  afterAll(async () => {
    await runtime.dispose();
  });

  for (const phase of ["active", "background", "admission"] as const)
    test.concurrent(`stops only its thread during ${phase} and resumes the same conversation`, async () => {
      const ready = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();

      try {
        const a = create(ThreadSpecSchema, { threadId: crypto.randomUUID(), cwd: root, enableAgentBus: true });
        a.providerThreadId = await runtime.runPromise(threads.create(a));

        if (phase !== "background") {
          const warm = crypto.randomUUID();
          await runtime.runPromise(
            threads.startTurn(a, warm, create(UserInputSchema, { text: "Remember the conversation" })),
          );
          await until(() => events.some((event) => event.turnId === warm && event.body.case === "turnFinished"));
        }

        const turnId = crypto.randomUUID();
        const text = PHASE_PROMPT[phase];

        const starting = runtime.runPromise(
          threads.startTurn(a, turnId, create(UserInputSchema, { text }), {
            model: "",
            effort: "",
            ...(phase === "admission" && {
              connectorsReady: () => {
                ready.resolve();

                return release.promise;
              },
            }),
          }),
        );

        if (phase === "admission") await ready.promise;
        else await starting;

        if (phase === "background")
          await until(() => events.some((event) => event.turnId === turnId && event.body.case === "turnFinished"));
        await until(() => probeRecords(trace).some((record) => record.session === a.providerThreadId));
        const pid = probeRecords(trace).findLast((record) => record.session === a.providerThreadId)!.pid;
        const unloading = runtime.runPromise(threads.unload(a.threadId));
        await Bun.sleep(10);
        release.resolve();
        await starting;
        await unloading;
        await waitForProcessStopped(pid);
        expect(threads.running(a.threadId)).toBe(false);
        expect(threads.running(sibling.threadId)).toBe(true);
        expect(threads.backgroundTasks().has(a.threadId)).toBe(false);
        expect(() => process.kill(siblingPid, 0)).not.toThrow();

        if (phase === "admission")
          expect(inputRecords(trace).flatMap((record) => record.parts.map((part) => part.text))).not.toContain(text);
        await runtime.runPromise(threads.unload(a.threadId));
        const next = crypto.randomUUID();
        await runtime.runPromise(
          threads.startTurn(a, next, create(UserInputSchema, { text: "Continue the conversation" })),
        );
        await until(() => events.some((event) => event.turnId === next && event.body.case === "turnFinished"));

        const latest = probeRecords(trace).findLast(
          (record) => record.session === a.providerThreadId && record.event === "turn",
        );

        expect(latest?.session).toBe(a.providerThreadId);
        expect(latest?.pid).not.toBe(pid);
        expect(threads.backgroundTasks().has(a.threadId)).toBe(false);
      } finally {
        release.resolve();
      }
    }, 15_000);
});
