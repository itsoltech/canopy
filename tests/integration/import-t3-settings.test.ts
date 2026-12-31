import { expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create, toJsonString } from "@bufbuild/protobuf";
import {
  ui,
  ProfileModelsSchema,
  AdvisorConfigSchema,
  PermissionMode,
  Provider,
  ProviderConfigurationMode,
  ProviderProfileKind,
} from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { tempDir } from "@canopy/testing";
import * as coreModels from "../../apps/gateway/src/core/core-models.ts";
import { eventually, failure } from "./support/gateway.ts";
import { importFixture } from "./support/imports.ts";

test.skipIf(!dockerAvailable)(
  "T3 settings migrate only chosen provider logins on the source worker and model defaults on the matching project",
  async () => {
    const dir = tempDir("canopy-import-t3-settings-");
    const source = join(dir, "userdata");
    const login = join(dir, "work-claude");
    const cwd = join(dir, "queues");

    for (const path of [source, login, cwd]) mkdirSync(path, { recursive: true });
    const secret = "private-account-marker-008327419";
    writeFileSync(join(login, ".credentials.json"), JSON.stringify({ access_token: secret }));
    writeFileSync(
      join(source, "settings.json"),
      JSON.stringify({
        providerInstances: {
          work: {
            driver: "claudeAgent",
            displayName: "Research",
            accentColor: "#004499",
            environment: [{ name: "CLAUDE_CONFIG_DIR", value: login, sensitive: false }],
            config: {
              launchArgs: "--dangerously-skip-permissions",
              customModels: [{ slug: "claude-next", name: "Custom" }],
            },
          },
          managed: { driver: "codex", config: { setupMode: "managed" } },
          cloud: {
            driver: "antigravity",
            config: { enabled: true, authMethod: "agent-platform", gcpProject: "billing-project" },
          },
          creds: { driver: "codex", environment: [{ name: "OPENAI_API_KEY", value: secret, sensitive: true }] },
        },
        favorites: [{ provider: "work", model: "claude-next" }],
        providerModelPreferences: { work: { hiddenModels: ["older-model"] } },
        defaultModelSelection: { instanceId: "work", model: "claude-next" },
        defaultRuntimeMode: "full-access",
        newWorktreesStartFromOrigin: true,
        textGenerationModelSelection: {
          provider: "codex",
          model: "text-mini",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
        threadTitleInstructions: "Use the ticket number",
        projectSettingsOverrides: {
          queues: { defaultRuntimeMode: "approval-required", defaultThreadEnvMode: "worktree" },
        },
        mcpServers: { shell: { command: "hidden-command", env: { TOKEN: secret } } },
      }),
    );
    {
      using db = new Database(join(source, "statev2.sqlite"), { create: true });
      db.exec(
        "CREATE TABLE projection_projects(project_id TEXT PRIMARY KEY,title TEXT,workspace_root TEXT,default_model_selection_json TEXT,scripts_json TEXT,deleted_at TEXT)",
      );
      db.query("INSERT INTO projection_projects VALUES('queues','Queues',?,?,?,NULL)").run(
        cwd,
        JSON.stringify({ provider: "codex", model: "project-model" }),
        JSON.stringify([{ command: secret }]),
      );
    }

    const f = await importFixture(dir, { t3Home: source, clis: [] });

    try {
      const { api } = f.gw;
      const second = await f.gw.addWorker("Other computer");
      const { scanId } = await api.scanImport({ workerId: f.workerId });
      const preview = async () => (await api.listImportLibrary({ scanId })).items;
      const before = await preview();
      expect(before.find((i) => i.name === "Queues · Default agent and model")?.status).toBe("unavailable");
      expect(before.find((i) => i.name === "Provider account · managed")?.reason).toContain("managed sign-in");
      expect(before.find((i) => i.name === "Provider account · cloud")?.reason).toContain("Google Cloud");
      expect(before.find((i) => i.name === "Provider account · creds")?.status).toBe("unavailable");
      expect(before.find((i) => i.name === "Permissions of new threads")?.status).toBe("unavailable");
      expect(before.find((i) => i.name === "Queues · Other T3 settings")?.reason).toContain("defaultProjectScripts");
      expect(before.every((i) => !i.suggested)).toBe(true);
      expect(before.map((i) => toJsonString(ui.ImportLibraryCandidateSchema, i)).join("")).not.toContain(secret);
      const project = (await api.createProject({ name: "Canopy queues" })).project!;
      await api.createWorkspace({ projectId: project.id, workerId: f.workerId, rootPath: cwd });
      const items = await preview();
      const choose = (name: string) => ({ key: items.find((i) => i.name === name)!.key });
      const model = choose("Default agent and model");
      expect(await failure(api.startImport({ scanId, library: [model] }))).toContain("Also choose");

      const run = await api.startImport({
        scanId,
        library: [
          model,
          choose("Queues · Default agent and model"),
          choose("Queues · Permissions of new threads"),
          choose("Queues · Default workspace"),
          choose("Start worktrees from remote"),
          choose("Thread title instructions"),
          choose("Text generation model"),
          choose("Provider account · Research"),
        ],
      });

      const done = await eventually(
        () => api.getImportRun({ runId: run.id, items: true }),
        (r) => r.status !== "running" && r.status !== "paused",
        20_000,
      );

      expect(done.library.map((i) => i.error)).toEqual(["", "", "", "", "", "", "", ""]);
      const providers = (await api.listProviderInstances({})).instances;
      const account = providers.find((i) => i.label === "Research")!;
      expect(account).toMatchObject({
        harness: Provider.CLAUDE,
        allWorkers: false,
        env: [],
        models: { custom: ["claude-next"], hidden: ["older-model"], favorites: ["claude-next"] },
      });
      expect(account.runtime?.homePath).toBe("");
      expect(account.workers.find((w) => w.workerId === f.workerId)).toMatchObject({
        enabled: true,
        overrides: {
          homePath: login,
          userConfiguration: { sourcePath: login, mode: ProviderConfigurationMode.ISOLATED, hooks: false },
        },
      });
      expect(account.workers.find((w) => w.workerId === second.workerId)).toMatchObject({ enabled: false });
      expect(
        (await api.getWorktreeSettings({ workerId: f.workerId, projectId: project.id })).settings?.defaultMode,
      ).toBe(ui.WorkspaceMode.NEW_WORKTREE);
      expect((await api.getWorktreeSettings({ workerId: f.workerId })).settings?.startFromRemote).toBe(true);
      const stored = await api.getSettings({});
      expect(stored.user?.threadDefaults).toMatchObject({
        provider: Provider.CLAUDE,
        providerProfileId: account.id,
        useLastAgent: false,
        models: [{ provider: Provider.CLAUDE, model: "claude-next" }],
        permissionMode: PermissionMode.UNSPECIFIED,
      });
      expect(stored.user?.textGeneration).toMatchObject({
        provider: Provider.CODEX,
        model: "text-mini",
        effort: "low",
        threadTitleInstructions: "Use the ticket number",
      });
      expect(stored.projects.find((p) => p.projectId === project.id)?.threadDefaults).toMatchObject({
        provider: Provider.CODEX,
        permissionMode: PermissionMode.ASK,
        models: [{ provider: Provider.CODEX, model: "project-model" }],
      });
      await api.updateUserSettings({
        expectedVersion: stored.user!.version,
        textGeneration: { ...stored.user!.textGeneration!, threadTitleInstructions: "Later edit" },
      });
      await api.undoImportRun({ runId: run.id });
      expect((await api.getSettings({})).user?.textGeneration).toMatchObject({
        model: "",
        threadTitleInstructions: "Later edit",
      });
      expect((await api.listProviderInstances({})).instances.some((i) => i.id === account.id)).toBe(false);

      const collision = (await preview()).find((i) => i.name === "Thread title instructions")!;
      expect(collision.status).toBe("conflict");
      const user = (await api.getSettings({})).user!;
      await api.updateUserSettings({
        expectedVersion: user.version,
        textGeneration: { ...user.textGeneration!, threadTitleInstructions: "Concurrent change" },
      });
      expect(
        await failure(api.startImport({ scanId, library: [{ key: collision.key, action: collision.actions[0]! }] })),
      ).toContain("Replace");
      expect((await api.getSettings({})).user?.textGeneration?.threadTitleInstructions).toBe("Concurrent change");

      const accountChoice = choose("Provider account · Research");

      async function importAccount() {
        const run = await api.startImport({ scanId, library: [accountChoice] });

        const finished = await eventually(
          () => api.getImportRun({ runId: run.id, items: true }),
          (r) => r.status !== "running" && r.status !== "paused",
        );

        expect(finished.library[0]?.status).toBe("done");

        return run.id;
      }

      await importAccount();
      await api.deleteProviderInstance({ harness: account.harness, id: account.id });
      await api.saveProviderInstance({
        create: true,
        harness: account.harness,
        id: account.id,
        label: "Replacement",
        kind: ProviderProfileKind.NATIVE,
        workerIds: [f.workerId],
      });
      expect((await preview()).find((i) => i.name === "Default agent and model")?.status).toBe("unavailable");
      expect(await failure(api.startImport({ scanId, library: [model] }))).toContain("Scan again");
      await api.deleteProviderInstance({ harness: account.harness, id: account.id });
      expect((await preview()).find((i) => i.name === "Provider account · Research")?.status).toBe("new");
      const pushedVersions: bigint[] = [];
      const savedVersions: bigint[] = [];
      const pushConfig = f.gw.core.link.pushConfig.bind(f.gw.core.link);
      const saveModels = coreModels.coreSaveModels;

      const pushSpy = spyOn(f.gw.core.link, "pushConfig").mockImplementation((workerId, config) => {
        if (workerId === f.workerId && config.version !== undefined) pushedVersions.push(config.version);

        return pushConfig(workerId, config);
      });

      const saveSpy = spyOn(coreModels, "coreSaveModels").mockImplementation(
        async (hostContext, workerId, version, profiles) => {
          await saveModels(hostContext, workerId, version, profiles);

          if (workerId === f.workerId) savedVersions.push(version);
        },
      );

      let restored: string;
      let configVersion: bigint;

      try {
        restored = await importAccount();
        // Restoring the account pushes the new configuration for both the instance and its worker override.
        // Wait for every pushed configuration's automatic catalog write to finish before injecting test models.
        ({ configVersion } = (await api.getOverview({})).workers.find((w) => w.id === f.workerId)!);
        const expectedWrites = pushedVersions.filter((version) => version === configVersion).length;
        expect(expectedWrites).toBeGreaterThan(0);

        const reported = await eventually(
          () => api.listModels({ workerId: f.workerId, unfiltered: true }),
          (catalog) =>
            savedVersions.filter((version) => version === configVersion).length >= expectedWrites &&
            catalog.workers.some((w) => w.configVersion === configVersion),
        );

        expect(savedVersions.filter((version) => version === configVersion).length).toBeGreaterThanOrEqual(
          expectedWrites,
        );
        expect(reported.workers[0]?.configVersion).toBe(configVersion);
      } finally {
        pushSpy.mockRestore();
        saveSpy.mockRestore();
      }

      await coreModels.coreSaveModels(f.gw.core, f.workerId, configVersion, [
        create(ProfileModelsSchema, {
          provider: Provider.CODEX,
          profileId: "native",
          models: [{ id: "another-model" }],
        }),
        create(ProfileModelsSchema, {
          provider: Provider.CLAUDE,
          profileId: account.id,
          models: [{ id: "base-model" }],
        }),
      ]);
      const catalogPreview = await preview();
      expect(catalogPreview.find((i) => i.name === "Queues · Default agent and model")?.reason).toContain(
        "project-model",
      );
      expect(catalogPreview.find((i) => i.name === "Default agent and model")?.status).toBe("new");
      const latest = (await api.getSettings({})).user!;
      await api.updateUserSettings({
        expectedVersion: latest.version,
        threadDefaults: {
          ...latest.threadDefaults!,
          advisor: create(AdvisorConfigSchema, {
            provider: Provider.CLAUDE,
            providerProfileId: account.id,
            model: "claude-next",
          }),
        },
      });
      await api.undoImportRun({ runId: restored });
      expect((await api.getImportRun({ runId: restored, items: true })).library[0]?.status).toBe("kept");
      expect((await api.listProviderInstances({})).instances.some((i) => i.id === account.id)).toBe(true);
    } finally {
      await f.close();
    }
  },
  120_000,
);
