import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ItemStatus, MentionKind, PermissionMode, Provider, ProviderProfileKind, type ui } from "@canopy/contracts";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { dockerAvailable } from "@canopy/db/testing";
import { ANTIGRAVITY_ACP_CAPABILITY, THREAD_PROVIDER_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { sidebarUsageAccounts } from "@canopy/domain/sidebar-usage";
import { accountsText, segmentUsageLabel, usageSummary, usageSummaryMeters } from "@canopy/domain/usage-summary";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDirs } from "@canopy/testing";
import { journalHello, openGatewayLink } from "@canopy/worker/gateway-link";
import { Journal } from "@canopy/worker/journal";
import { serveLink, WorkerHost } from "@canopy/worker/runtime";
import { ManagedRuntime, Schema } from "effect";
import {
  cacheAntigravityPricing,
  carbonPriceFixture,
} from "../../apps/worker/src/providers/fixtures/antigravity-pricing.ts";
import { eventually, startTestGateway, type ScriptedTestGateway, type TestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { snapshot } from "./support/thread-move.ts";

const makeTemp = tempDirs();
const executable = resolve(import.meta.dir, "../../apps/worker/src/providers/antigravity/fixtures/agent.ts");

async function withWorker<T>(
  gateway: ScriptedTestGateway,
  registration: Awaited<ReturnType<ScriptedTestGateway["addWorker"]>>,
  dataDir: string,
  run: () => Promise<T>,
  version = "1.5.16",
  capabilities: readonly string[] = [],
): Promise<T> {
  const runtime = ManagedRuntime.make(Journal.layer(join(dataDir, "journal.db")));

  const host = new WorkerHost({
    runtime,
    dataDir,
    clientVersion: "test",
    deviceHomes: {
      codex: join(dataDir, "device-codex"),
      claude: join(dataDir, "device-claude"),
      antigravity: join(dataDir, "device-agy"),
      agents: join(dataDir, ".agents", "skills"),
    },
    probe: {
      which: () => null,
      version: (path) => (path === executable ? version : undefined),
      realDirectory: (p) => p,
      login: () => "fixture login",
    },
  });

  try {
    const link = await openGatewayLink({
      baseUrl: gateway.grpcUrl,
      credential: registration.credential,
      hello: {
        workerId: registration.workerId,
        capabilities: [
          ANTIGRAVITY_ACP_CAPABILITY,
          THREAD_PROVIDER_SWITCH_CAPABILITY,
          "provider_account_status",
          ...capabilities,
        ],
        homeDirectory: dataDir,
        scratchRoot: join(dataDir, "scratch"),
        ...(await runtime.runPromise(journalHello())),
      },
    });

    const serving = serveLink(link, host, runtime);

    try {
      const available = await eventually(
        async () => {
          const worker = (await gateway.api.getOverview({})).workers.find((w) => w.id === registration.workerId);

          return (
            worker?.online && worker.providerInstances.some((i) => i.harness === Provider.ANTIGRAVITY && i.available)
          );
        },
        Boolean,
        15_000,
      );

      expect(available).toBe(true);

      return await run();
    } finally {
      link.close();
      await serving;
    }
  } finally {
    await host.close();
    await runtime.dispose();
  }
}

test("imported shared skills appear in the Antigravity composer and a selection reaches ACP", async () => {
  const gateway = await startScriptedSqliteTestGateway();

  try {
    const dataDir = makeTemp("canopy-agy-skills-worker-");
    const root = makeTemp("canopy-agy-skills-project-");
    const shadow = join(dataDir, "shadow");
    const prompt = join(dataDir, "prompt.json");

    const writeSkill = (dir: string, name: string) => {
      const folder = join(dir, "skills", name);
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        join(folder, "SKILL.md"),
        `---\nname: ${name}\ndescription: Review fixture.\n---\nRun the review.\n`,
      );
    };

    writeSkill(join(dataDir, ".agents"), "shared-review");
    writeSkill(join(dataDir, ".agents"), "unimported-shared");
    writeSkill(join(dataDir, "device-agy"), "terminal-only");
    writeSkill(join(dataDir, "antigravity-home"), "default-instance-only");
    writeSkill(join(root, ".agents"), "project-review");
    const registration = await gateway.addWorker("Antigravity skills", [root]);
    const { workerId } = registration;

    await gateway.runtime.runPromise(
      GatewayStore.use((store) =>
        store.setWorkerConfig(
          workerId,
          { allowedRoots: [root], antigravity: { enabled: true, executablePath: executable } },
          gateway.userId,
        ),
      ),
    );
    await gateway.api.saveProviderInstance({
      harness: Provider.ANTIGRAVITY,
      id: "native",
      kind: ProviderProfileKind.NATIVE,
      runtime: { shadowHomePath: shadow },
      env: [{ name: "TEST_AGY_PROMPT_FILE", value: prompt }],
    });

    await withWorker(
      gateway,
      registration,
      dataDir,
      async () => {
        const { scanId } = await gateway.api.scanImport({ workerId });
        const { items } = await gateway.api.listImportLibrary({ scanId });
        const shared = items.find((item) => item.sharedSkills && item.name === "shared-review")!;
        const run = await gateway.api.startImport({ scanId, library: [{ key: shared.key }] });

        const finished = await eventually(
          () => gateway.api.getImportRun({ runId: run.id, items: true }),
          (state) => state.library[0]?.status === "done",
        );

        expect(finished.library[0]?.status).toBe("done");

        const path = join(shadow, "skills", "shared-review", "SKILL.md");

        const ready = ({ worker }: Awaited<ReturnType<typeof gateway.api.getWorkerEnvironment>>) =>
          worker?.report?.skills.some((skill) => skill.path === dirname(path) && skill.status === "applied");

        const applied = await eventually(
          () => gateway.api.getWorkerEnvironment({ workerId }),
          (state) => !!ready(state),
        );

        expect(ready(applied)).toBe(true);

        const projectId = (await gateway.api.createProject({ name: "Antigravity skills" })).project!.id;
        const workspaceId = (await gateway.api.createWorkspace({ projectId, workerId, rootPath: root })).workspace!.id;
        const provider = Provider.ANTIGRAVITY;
        const draft = await gateway.api.listMentionCatalog({ scope: { workspaceId, provider } });
        expect(draft.catalog?.entries.map((entry) => entry.name)).toEqual(["project-review", "shared-review"]);

        const scratch = (await gateway.api.getOverview({})).projects
          .find((project) => project.kind === "scratch")
          ?.workspaces.find((workspace) => workspace.workerId === workerId);

        const noProject = await gateway.api.listMentionCatalog({ scope: { workspaceId: scratch!.id, provider } });
        expect(noProject.catalog?.entries.map((entry) => entry.name)).toEqual(["shared-review"]);

        const threadId = (await gateway.api.createThread({ projectId, workspaceId, provider, model: "gemini-3.1-pro" }))
          .thread!.id;

        await stateWhen(gateway, threadId, ({ thread }) => thread?.status === "idle");
        const { catalog } = await gateway.api.listMentionCatalog({ scope: { threadId } });
        const skill = catalog!.entries.find((entry) => entry.name === "shared-review")!;
        expect(skill).toMatchObject({ kind: MentionKind.SKILL, path, description: "Review fixture." });
        const text = "$shared-review";

        const sent = await gateway.api.sendMessage({
          threadId,
          text,
          mentions: [{ kind: skill.kind, name: skill.name, path: skill.path, start: 0, end: text.length }],
        });

        await stateWhen(gateway, threadId, (state) =>
          state.turns.some((t) => t.id === sent.turn?.id && t.status === "completed"),
        );
        const blocks = Schema.decodeUnknownSync(Schema.Array(Schema.String))(await Bun.file(prompt).json());
        expect(blocks.join("\n")).toContain(
          "Use the selected skills (shared-review). Read their SKILL.md from the session's available skills list",
        );
        expect(blocks.join("\n")).not.toContain(path);
      },
      "1.5.16",
      ["cli_import_v1", "cli_import_library_v1", "agent_environment_v1", "agent_skills_v1"],
    );
  } finally {
    await gateway.close();
  }
}, 35_000);

test("Antigravity account quotas flow from agy into SQLite and the provider overview", async () => {
  let quotaNow: number | undefined;
  const gateway = await startScriptedSqliteTestGateway({ quotaClock: () => quotaNow ?? Date.now() });

  try {
    const dataDir = makeTemp("canopy-agy-usage-worker-");
    const root = makeTemp("canopy-agy-usage-workspace-");
    const file = join(dataDir, "device-account-usage");
    const reset = new Date(Date.now() + 3_600_000).toISOString();
    const exhausted = { id: "shared-pro", name: "Gemini Pro", remaining_fraction: 0, reset_time: reset };

    const writeUsage = (remaining: number) =>
      Bun.write(
        file,
        JSON.stringify({
          status: "SUCCESS",
          command: {
            name: "usage",
            data: {
              groups: [
                {
                  name: "Models",
                  buckets: [
                    exhausted,
                    exhausted,
                    { id: "flash", name: "Gemini Flash", remaining_fraction: remaining },
                    { id: "credits", name: "Credits", remaining_amount: 37 },
                    { id: "disabled", name: "Disabled", remaining_fraction: 0, disabled: true },
                  ],
                },
              ],
            },
          },
        }),
      );

    await writeUsage(0.75);

    async function registerWorker(name: string) {
      const registration = await gateway.addWorker(name, [root]);

      await gateway.runtime.runPromise(
        GatewayStore.use((store) =>
          store.setWorkerConfig(
            registration.workerId,
            {
              allowedRoots: [root],
              antigravity: { enabled: true, executablePath: executable },
            },
            gateway.userId,
          ),
        ),
      );

      return registration;
    }

    const registration = await registerWorker("Antigravity quotas");
    const second = await registerWorker("Another Antigravity worker");
    const { workerId } = registration;
    await gateway.api.saveProviderInstance({
      harness: Provider.ANTIGRAVITY,
      id: "native",
      kind: ProviderProfileKind.NATIVE,
      env: [{ name: "TEST_AGY_USAGE_FILE", value: file }],
    });

    await withWorker(
      gateway,
      registration,
      dataDir,
      async () => {
        const refresh = async (targetWorkerId = workerId) => {
          const result = await gateway.api.refreshProviders({
            workerId: targetWorkerId,
            harness: Provider.ANTIGRAVITY,
            id: "native",
            accountOnly: true,
          });

          expect(result.skipped).toEqual([]);
        };

        const readWorkers = async () =>
          (await gateway.api.getOverview({})).workers.filter((worker) => worker.id === workerId);

        const quotas = (workers: readonly ui.Worker[]) => sidebarUsageAccounts(workers)[0]?.usage.windows;
        const workers = await eventually(readWorkers, (items) => !!quotas(items)?.length);
        const windows = quotas(workers);

        expect(windows?.map((window) => [window.label, window.usedPercent, window.reached])).toEqual([
          ["Models · Gemini Pro", 100, true],
          ["Models · Gemini Flash", 25, false],
        ]);
        expect(windows?.[0]?.resetsAt && timestampDate(windows[0].resetsAt).toISOString()).toBe(reset);
        expect(usageSummary(sidebarUsageAccounts(workers), [])[0]).toMatchObject({
          name: "Antigravity",
          window: { percentLeft: 0 },
        });

        await withWorker(
          gateway,
          second,
          makeTemp("canopy-agy-usage-second-worker-"),
          async () => {
            await refresh(second.workerId);

            const readBoth = async () => sidebarUsageAccounts((await gateway.api.getOverview({})).workers);

            const readings = await eventually(
              readBoth,
              (items) =>
                items.some((reading) => reading.key.startsWith(`${workerId}:`)) &&
                items.some((reading) => reading.key.startsWith(`${second.workerId}:`)),
            );

            expect(readings).toHaveLength(2);
            const row = usageSummary(readings, []).find((item) => item.provider === Provider.ANTIGRAVITY);

            expect(row?.segments.map((segment) => segment.percentLeft)).toEqual([0]);
            expect(row && accountsText(row)).toBe("");
            expect(row && usageSummaryMeters(row).map(({ window }) => [window?.name, window?.percentLeft])).toEqual([
              ["Models · Gemini Flash", 75],
              ["Models · Gemini Pro", 0],
            ]);
            expect(
              row &&
                usageSummaryMeters(row).flatMap(({ segments }) =>
                  segments.map((segment) => segmentUsageLabel(segment, 0, "Quota")),
                ),
            ).toEqual([undefined, undefined]);
          },
          "1.5.22",
        );

        await writeUsage(0.5);
        await refresh();
        const updated = await eventually(readWorkers, (items) => quotas(items)?.[1]?.usedPercent === 50);
        expect(quotas(updated)?.[1]?.usedPercent).toBe(50);

        await Bun.write(file, "");
        await refresh();

        expect(quotas(await eventually(readWorkers, (items) => !quotas(items)?.length))).toBeUndefined();

        const projectId = (await gateway.api.createProject({ name: "Antigravity quota recovery" })).project!.id;
        const workspaceId = (await gateway.api.createWorkspace({ projectId, workerId, rootPath: root })).workspace!.id;

        const threadId = (
          await gateway.api.createThread({
            projectId,
            workspaceId,
            provider: Provider.ANTIGRAVITY,
            model: "gemini-3.1-pro",
          })
        ).thread!.id;

        const read = () => gateway.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId)));
        const failed = (await gateway.api.sendMessage({ threadId, text: "Reach the individual quota" })).turn!;
        const waiting = await eventually(read, (turns) => turns[1]?.trigger === "recovery", 15_000);
        expect(waiting[0]).toMatchObject({ id: failed.id, status: "failed" });
        expect(waiting[1]).toMatchObject({ status: "queued", resumes_turn_id: failed.id, input: { text: "Continue" } });

        quotaNow = Date.now() + 8 * 60_000;
        await gateway.core.usage.pumpDue();
        const resumed = await eventually(read, (turns) => turns[1]?.status === "completed", 15_000);
        expect(resumed[1]).toMatchObject({ id: waiting[1]!.id, status: "completed" });
      },
      "1.5.22",
    );
  } finally {
    await gateway.close();
  }
}, 35_000);

test("Antigravity recovers from a quota notice with end_turn when the account confirms exhaustion", async () => {
  let quotaNow: number | undefined;
  const gateway = await startScriptedSqliteTestGateway({ quotaClock: () => quotaNow ?? Date.now() });

  try {
    const dataDir = makeTemp("canopy-agy-notice-worker-");
    const root = makeTemp("canopy-agy-notice-workspace-");
    const file = join(dataDir, "device-account-usage");
    const reset = Math.ceil((Date.now() + 436_000) / 1000) * 1000;

    const writeUsage = (path: string, remaining: number) =>
      Bun.write(
        path,
        JSON.stringify({
          status: "SUCCESS",
          command: {
            name: "usage",
            data: {
              groups: [
                {
                  name: "Models",
                  buckets: [
                    {
                      id: "pro",
                      name: "Gemini Pro",
                      remaining_fraction: remaining,
                      reset_time: new Date(reset).toISOString(),
                    },
                    { id: "flash", name: "Gemini Flash", remaining_fraction: 1 },
                  ],
                },
              ],
            },
          },
        }),
      );

    await writeUsage(file, 0.05);
    const registration = await gateway.addWorker("Antigravity quota notice", [root]);
    const { workerId } = registration;

    await gateway.runtime.runPromise(
      GatewayStore.use((store) =>
        store.setWorkerConfig(
          workerId,
          { allowedRoots: [root], antigravity: { enabled: true, executablePath: executable } },
          gateway.userId,
        ),
      ),
    );
    await gateway.api.saveProviderInstance({
      harness: Provider.ANTIGRAVITY,
      id: "native",
      kind: ProviderProfileKind.NATIVE,
      env: [{ name: "TEST_AGY_USAGE_FILE", value: file }],
    });

    await withWorker(
      gateway,
      registration,
      dataDir,
      async () => {
        const readUsage = async () => sidebarUsageAccounts((await gateway.api.getOverview({})).workers);
        const usage = await eventually(readUsage, (accounts) => accounts[0]?.usage.windows[0]?.usedPercent === 95);
        expect(usage[0]?.usage.windows[0]?.usedPercent).toBe(95);

        const projectId = (await gateway.api.createProject({ name: "Antigravity quota notice" })).project!.id;
        const workspaceId = (await gateway.api.createWorkspace({ projectId, workerId, rootPath: root })).workspace!.id;

        const threadId = (
          await gateway.api.createThread({
            projectId,
            workspaceId,
            provider: Provider.ANTIGRAVITY,
            model: "gemini-3.1-pro",
          })
        ).thread!.id;

        const read = () => gateway.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId)));

        const sendNotice = async () =>
          (await gateway.api.sendMessage({ threadId, text: "Emit the quota notice" })).turn!;

        const unconfirmed = await sendNotice();
        const completed = await eventually(read, (turns) => turns[0]?.status === "completed", 15_000);
        expect(completed.map(({ id, status }) => ({ id, status }))).toEqual([
          { id: unconfirmed.id, status: "completed" },
        ]);

        await writeUsage(file + ".after-prompt", 0);
        const blocked = await sendNotice();
        const waiting = await eventually(read, (turns) => turns[2]?.trigger === "recovery", 15_000);
        expect(waiting[1]).toMatchObject({ id: blocked.id, status: "failed" });
        expect(waiting[1]?.error_code).toMatch(
          new RegExp(`^usage_limit:antigravity_quota_[a-f0-9]{24}:${reset / 1000}$`),
        );
        expect(waiting[2]).toMatchObject({
          status: "queued",
          resumes_turn_id: blocked.id,
          input: { text: "Continue" },
        });

        quotaNow = reset + 1000;
        await gateway.core.usage.pumpDue();
        const resumed = await eventually(read, (turns) => turns[2]?.status === "completed", 15_000);
        expect(resumed[2]).toMatchObject({ id: waiting[2]!.id, status: "completed" });
      },
      "1.5.22",
    );
  } finally {
    await gateway.close();
  }
}, 35_000);

async function stateWhen(
  gateway: Pick<TestGateway, "api">,
  threadId: string,
  matches: (state: ui.ThreadSnapshot) => boolean,
) {
  const state = await eventually(() => snapshot(gateway, threadId), matches, 15_000);

  if (!matches(state))
    throw new Error(`Timed out waiting for ACP thread. Turn states: ${state.turns.map((t) => t.status).join(", ")}.`);

  return state;
}

const replies = (state: ui.ThreadSnapshot, turnId: string) =>
  state.items.flatMap(({ item, turnId: owner }) =>
    owner === turnId && item?.content.case === "agentMessage" ? [item.content.value.text] : [],
  );

async function switchProfile(gateway: TestGateway, threadId: string, promptFile: string, previousReply: string) {
  const { thread } = await gateway.api.getThread({ threadId });

  if (!thread?.canSwitchProvider) throw new Error("Missing the source binding");
  const text = "Continue the previous review on the other account.";

  const { turn } = await gateway.api.switchThreadProvider({
    provider: Provider.ANTIGRAVITY,
    providerProfileId: "other",
    expectedProvider: thread.provider,
    expectedProviderProfileId: thread.providerProfileId,
    expectedProviderThreadId: thread.providerThreadId,
    expectedProviderBindingId: thread.providerBindingId,
    message: { threadId, text, model: "gemini-4-carbon", clientRequestId: crypto.randomUUID() },
  });

  if (!turn) throw new Error("Missing the switch turn");

  const completed = await stateWhen(gateway, threadId, (s) =>
    s.turns.some((t) => t.id === turn.id && t.status === "completed"),
  );

  expect(completed.thread?.providerProfileId).toBe("other");
  expect(completed.thread?.providerThreadId).not.toBe(thread.providerThreadId);
  const blocks = Schema.decodeUnknownSync(Schema.Array(Schema.String))(await Bun.file(promptFile).json());
  expect(blocks[0]).toContain(previousReply);
  expect(blocks[0]).toContain("Review with approval");
  expect(blocks[0]).not.toContain(text);
  expect(blocks[1]).toContain(text);
}

async function signIn(gateway: TestGateway, workerId: string, accountStateFile: string) {
  const account = async () =>
    (await gateway.api.listProviderInstances({})).instances
      .find((i) => i.harness === Provider.ANTIGRAVITY && i.id === "native")
      ?.workers.find((w) => w.workerId === workerId)?.account;

  const catalog = async () =>
    (await gateway.api.listModels({ workerId })).workers
      .find((w) => w.workerId === workerId)
      ?.profiles.find((p) => p.provider === Provider.ANTIGRAVITY && p.profileId === "native");

  const refresh = async () => {
    const result = await gateway.api.refreshProviders({
      workerId,
      harness: Provider.ANTIGRAVITY,
      id: "native",
      accountOnly: true,
    });

    expect(result.skipped).toEqual([]);

    return account();
  };

  expect(await eventually(account, (status) => status?.state === "signed_out")).toMatchObject({ state: "signed_out" });
  expect(await eventually(catalog, (profile) => Boolean(profile?.detail))).toMatchObject({
    models: [],
    detail: "Authentication required",
  });

  await Bun.write(accountStateFile, "error");
  expect(await refresh()).toMatchObject({ state: "error", detail: "Could not read account status from the CLI." });

  await Bun.write(accountStateFile, "signed_in");
  expect(await refresh()).toMatchObject({ state: "signed_in", authMethod: "Account", email: "", configDir: "" });

  return eventually(catalog, (profile) => Boolean(profile?.models.length), 15_000);
}

test.skipIf(!dockerAvailable)(
  "native Antigravity recovers after sign-in, handles approval and interruption, and continues on another profile",
  async () => {
    const gateway = await startTestGateway();

    try {
      const dataDir = makeTemp("canopy-agy-worker-");
      cacheAntigravityPricing(dataDir, "google", { "gemini-4-carbon": carbonPriceFixture });
      const repo = makeTemp("canopy-agy-workspace-");
      const accountStateFile = join(dataDir, "device-account-state");
      await Bun.write(accountStateFile, "signed_out");
      const registration = await gateway.addWorker("Antigravity", [repo]);
      const { workerId } = registration;
      await gateway.runtime.runPromise(
        GatewayStore.use((s) =>
          s.setWorkerConfig(
            workerId,
            {
              allowedRoots: [repo],
              antigravity: { enabled: true, executablePath: executable },
            },
            gateway.userId,
          ),
        ),
      );
      await gateway.api.saveProviderInstance({
        harness: Provider.ANTIGRAVITY,
        id: "native",
        kind: ProviderProfileKind.NATIVE,
        env: [{ name: "TEST_AGY_ACCOUNT_STATE", value: accountStateFile }],
      });
      const promptFile = join(dataDir, "other-account-prompt");
      await gateway.api.saveProviderInstance({
        harness: Provider.ANTIGRAVITY,
        id: "other",
        create: true,
        label: "Other account",
        kind: ProviderProfileKind.NATIVE,
        workerIds: [workerId],
        env: [{ name: "TEST_AGY_PROMPT_FILE", value: promptFile }],
      });
      const model = "gemini-4-carbon";
      const answer = model + ", high, deny";

      const threadId = await withWorker(gateway, registration, dataDir, async () => {
        const catalog = (await signIn(gateway, workerId, accountStateFile))?.models;

        expect(catalog?.find((m) => m.isDefault)).toMatchObject({
          id: "gemini-3.1-pro",
          defaultEffort: "low",
        });
        expect(catalog?.find((m) => m.id === model)?.efforts).toEqual(["low", "high"]);
        const projectId = (await gateway.api.createProject({ name: "Antigravity" })).project!.id;
        const workspaceId = (await gateway.api.createWorkspace({ projectId, workerId, rootPath: repo })).workspace!.id;

        const threadId = (
          await gateway.api.createThread({
            projectId,
            workspaceId,
            title: "Native ACP",
            provider: Provider.ANTIGRAVITY,
            model,
            effort: "high",
            permissionMode: PermissionMode.ASK,
            clientRequestId: crypto.randomUUID(),
          })
        ).thread!.id;

        const idle = await eventually(
          () => gateway.api.getThread({ threadId }),
          (r) => r.thread?.status === "idle",
          15_000,
        );

        expect(idle.thread?.status).toBe("idle");

        const turnId = (
          await gateway.api.sendMessage({
            threadId,
            text: "Review with approval",
            clientRequestId: crypto.randomUUID(),
          })
        ).turn!.id;

        const pending = (state: ui.ThreadSnapshot) =>
          state.interactions.find((i) => i.turnId === turnId && i.status === "pending");

        const waiting = await stateWhen(gateway, threadId, (s) => !!pending(s));
        const approval = pending(waiting);
        expect(approval?.toolName).toBe("File review.txt");
        const target = join(repo, "review.txt");
        expect(JSON.parse(approval!.requestJson)).toMatchObject({
          input: { Path: target },
          locations: [{ path: target }],
        });
        await gateway.api.answerInteraction({ requestId: approval!.requestId, allow: false });

        const finished = await stateWhen(gateway, threadId, (s) =>
          s.turns.some((t) => t.id === turnId && t.status === "completed"),
        );

        expect(replies(finished, turnId)).toContain(answer);
        const usage = finished.turns.find((t) => t.id === turnId)?.usage;
        expect(usage).toMatchObject({
          model,
          inputTokens: 20n,
          outputTokens: 5n,
          cachedInputTokens: 5n,
          reasoningOutputTokens: 3n,
          pricingVersion: expect.stringContaining("gemini-4-carbon.toml"),
        });
        expect(usage?.estimatedCostUsd).toBeGreaterThan(0);
        expect(usage?.reportedCostUsd).toBeUndefined();

        const stats = await gateway.api.getUsageStats({ days: 7, provider: "antigravity" });
        expect(stats.totals).toMatchObject({
          reports: 1n,
          effectiveEstimatedCostReports: 1n,
          unknownEffectiveCostReports: 0n,
          effectiveCostUsd: usage?.estimatedCostUsd,
        });
        expect(stats.days.flatMap((day) => day.providers)).toContainEqual(
          expect.objectContaining({
            key: "antigravity",
            totals: expect.objectContaining({ effectiveCostUsd: usage?.estimatedCostUsd }),
          }),
        );
        expect(
          finished.items.some(
            ({ item, turnId: owner }) =>
              owner === turnId &&
              item?.content.case === "agentBusCall" &&
              item.content.value.toolName === "list_threads" &&
              !item.content.value.isError,
          ),
        ).toBe(true);

        return threadId;
      });

      await withWorker(gateway, registration, dataDir, async () => {
        const resumed = (
          await gateway.api.sendMessage({
            threadId,
            text: "Recall the previous review",
            clientRequestId: crypto.randomUUID(),
          })
        ).turn!.id;

        const completed = await stateWhen(gateway, threadId, (s) =>
          s.turns.some((t) => t.id === resumed && t.status === "completed"),
        );

        expect(replies(completed, resumed)).toContain("Restored: " + answer);

        const interrupted = (
          await gateway.api.sendMessage({
            threadId,
            text: "Wait for interruption",
            clientRequestId: crypto.randomUUID(),
          })
        ).turn!.id;

        const streaming = await stateWhen(gateway, threadId, (s) =>
          replies(s, interrupted).includes("Waiting for interruption"),
        );

        const thoughts = streaming.items.flatMap(({ turnId, item }) =>
          turnId === interrupted && item?.content.case === "reasoning"
            ? [{ text: item.content.value.text, status: item.status }]
            : [],
        );

        expect(thoughts).toEqual([
          { text: "Check the file", status: ItemStatus.COMPLETED },
          { text: "Review the result", status: ItemStatus.COMPLETED },
          { text: "Prepare the reply", status: ItemStatus.COMPLETED },
        ]);

        await gateway.api.interruptThread({ threadId });

        await stateWhen(gateway, threadId, (s) =>
          s.turns.some((t) => t.id === interrupted && t.status === "interrupted"),
        );
        await switchProfile(gateway, threadId, promptFile, answer);
      });
    } finally {
      await gateway.close();
    }
  },
  90_000,
);
