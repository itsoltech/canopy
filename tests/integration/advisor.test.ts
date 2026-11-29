import { expect, test } from "bun:test";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { AdvisorConfigSchema, Provider, TurnOutcome, UsageScope, ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { eventually, failure, startTestGateway, type TestGateway } from "./support/gateway.ts";

async function advisorPlacement(gw: TestGateway, name: string) {
  const project = (await gw.api.createProject({ name })).project!;

  const workspace = (await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" }))
    .workspace!;

  return { projectId: project.id, workspaceId: workspace.id };
}

test.skipIf(!dockerAvailable)(
  "personal advisor scope filters new thread snapshots while per-thread and project overrides win",
  async () => {
    const gw = await startTestGateway();

    const personal = create(AdvisorConfigSchema, {
      provider: Provider.CODEX,
      providerProfileId: "native",
      model: "gpt-5.5",
      automaticReview: true,
    });

    const custom = create(AdvisorConfigSchema, {
      provider: Provider.CODEX,
      providerProfileId: "native",
      model: "gpt-6.1-sol",
    });

    const off = create(AdvisorConfigSchema);

    try {
      const a = await advisorPlacement(gw, "Scope A");
      const b = await advisorPlacement(gw, "Scope B");

      const overview = await eventually(
        () => gw.api.getOverview({}),
        (view) => view.projects.some((project) => project.kind === "scratch" && project.workspaces.length > 0),
      );

      const scratch = overview.projects.find((project) => project.kind === "scratch")!;
      const noProject = { projectId: scratch.id, workspaceId: scratch.workspaces[0]!.id };
      let user = (await gw.api.getSettings({})).user!;

      const scope = async (selection?: MessageInitShape<typeof ui.AdvisorProjectsSchema>) => {
        const response = await gw.api.updateUserSettings({
          expectedVersion: user.version,
          threadDefaults: { advisor: personal, advisorProjects: selection },
        });

        user = response.settings!;
      };

      const start = async (
        placement: { projectId: string; workspaceId: string },
        extra: MessageInitShape<typeof ui.CreateThreadRequestSchema> = {},
      ) =>
        (await gw.api.createThread({ ...placement, provider: Provider.CODEX, title: "Advisor scope", ...extra }))
          .thread!;

      // The pre-scope wire shape still applies to existing and future placements.
      await scope();
      const original = await start(a, { initialMessage: "Fork source" });
      expect(original.advisor).toEqual(personal);
      expect((await start(b)).advisor).toEqual(personal);
      expect((await start(noProject)).advisor).toEqual(personal);

      await scope({ projectIds: [a.projectId] });
      const c = await advisorPlacement(gw, "Scope C");
      expect((await start(a)).advisor).toEqual(personal);
      const outside = await start(b);
      expect(outside.advisor).toEqual(off);
      expect((await start(c)).advisor).toEqual(off);
      expect((await start(noProject)).advisor).toEqual(off);
      expect((await start(c, { advisor: custom })).advisor).toEqual(custom);
      expect((await start(a, { advisor: {} })).advisor).toEqual(off);

      await scope({});
      expect((await gw.api.getSettings({})).user?.threadDefaults?.advisorProjects).toEqual(
        create(ui.AdvisorProjectsSchema),
      );
      expect((await start(a)).advisor).toEqual(off);
      expect((await start(noProject)).advisor).toEqual(off);

      await scope({ noProject: true });
      expect((await start(noProject)).advisor).toEqual(personal);
      expect((await start(a)).advisor).toEqual(off);
      await eventually(
        () => gw.api.getThread({ threadId: original.id }),
        (response) => response.thread?.lastTurnStatus === "completed",
      );
      const fork = await start(a, { parentThreadId: original.id, fork: true });
      expect(fork.advisor).toEqual(personal);

      await scope({ projectIds: [a.projectId] });
      expect(
        await failure(
          gw.api.updateProjectSettings({ projectId: a.projectId, threadDefaults: { advisorProjects: {} } }),
        ),
      ).toContain("advisor project scope");
      await gw.api.updateProjectSettings({ projectId: a.projectId, threadDefaults: { advisor: {} } });
      await gw.api.updateProjectSettings({ projectId: b.projectId, threadDefaults: { advisor: custom } });
      expect((await start(a)).advisor).toEqual(off);
      expect((await start(b)).advisor).toEqual(custom);

      await scope();
      const stored = (await gw.api.getSettings({})).user?.threadDefaults;
      expect(stored?.advisorProjects).toBeUndefined();
      expect((await start(c)).advisor).toEqual(personal);
      expect((await start(noProject)).advisor).toEqual(personal);
      expect((await gw.api.getThread({ threadId: original.id })).thread?.advisor).toEqual(personal);
      expect((await gw.api.getThread({ threadId: outside.id })).thread?.advisor).toEqual(off);
    } finally {
      await gw.close();
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "advisor settings resolve at creation and survive every thread read and the WorkerLink",
  async () => {
    const gw = await startTestGateway();

    const selected = create(AdvisorConfigSchema, {
      provider: Provider.CODEX,
      providerProfileId: "native",
      model: "gpt-5.5",
      automaticReview: true,
    });

    try {
      const project = (await gw.api.createProject({ name: "Advisor configuration" })).project!;

      const workspace = (
        await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
      ).workspace!;

      const input = { projectId: project.id, workspaceId: workspace.id, provider: Provider.CODEX };
      const user = (await gw.api.getSettings({})).user!;
      await gw.api.updateUserSettings({ expectedVersion: user.version, threadDefaults: { advisor: selected } });

      const inherited = (await gw.api.createThread({ ...input, title: "Inherited", initialMessage: "Source turn" }))
        .thread!;

      expect(inherited.advisor).toEqual(selected);
      await gw.api.updateProjectSettings({
        projectId: project.id,
        expectedVersion: 0n,
        threadDefaults: { advisor: {} },
      });
      const disabled = (await gw.api.createThread({ ...input, title: "Project off" })).thread!;
      expect(disabled.advisor).toEqual(create(AdvisorConfigSchema));

      await gw.api.updateThread({ threadId: disabled.id, advisor: selected });
      await gw.api.updateThread({ threadId: disabled.id, title: "Renamed" });
      expect((await gw.api.getThread({ threadId: disabled.id })).thread?.advisor).toEqual(selected);
      expect((await gw.api.listThreads({})).threads.find(({ id }) => id === disabled.id)?.advisor).toEqual(selected);

      const controller = new AbortController();
      let overviewChecked = false;

      try {
        for await (const { change } of gw.api.watchOverview(
          { includeSnapshot: true },
          { signal: controller.signal, timeoutMs: 3000 },
        )) {
          if (change.case !== "mobileSnapshot") continue;
          overviewChecked = true;
          expect(change.value.threads.find(({ id }) => id === disabled.id)?.advisor).toEqual(selected);
          break;
        }
      } finally {
        controller.abort();
      }

      expect(overviewChecked).toBe(true);

      await gw.api.sendMessage({ threadId: disabled.id, text: "Start with the selected advisor." });

      const command = await eventually(
        async () =>
          gw.worker.commands.find((item) => item.case === "startTurn" && item.value.thread?.threadId === disabled.id),
        Boolean,
      );

      expect(command?.case === "startTurn" && command.value.thread?.advisor).toEqual(selected);

      await eventually(
        () => gw.api.getThread({ threadId: inherited.id }),
        (response) => response.thread?.lastTurnStatus === "completed",
      );

      const fork = (await gw.api.createThread({ ...input, parentThreadId: inherited.id, fork: true, title: "Fork" }))
        .thread!;

      expect(fork.advisor).toEqual(selected);
      await gw.api.updateThread({ threadId: disabled.id, advisor: {} });
      expect((await gw.api.getThread({ threadId: disabled.id })).thread?.advisor).toEqual(create(AdvisorConfigSchema));
    } finally {
      await gw.close();
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "shared new-thread drafts preserve advisor selection, explicit Off and inherited default separately",
  async () => {
    const gw = await startTestGateway();

    const draft = create(ui.ComposerDraftSchema, {
      id: Bun.randomUUIDv7(),
      deviceId: "desktop",
      deviceName: "Desktop",
      target: {},
      content: {
        text: "Implement this change",
        clientRequestId: Bun.randomUUIDv7(),
        advisor: { provider: Provider.CODEX, providerProfileId: "native", model: "gpt-5.5" },
      },
    });

    try {
      const sync = async (expectedRevision: bigint) => {
        const saved = await gw.api.saveComposerDraft({ draft, expectedRevision, mutationId: Bun.randomUUIDv7() });
        const { drafts } = await gw.api.listComposerDrafts({ deviceId: "phone" });

        expect(drafts.find(({ id }) => id === draft.id)?.content?.advisor).toEqual(draft.content?.advisor);

        return saved.revision;
      };

      const selected = await sync(0n);
      draft.content!.advisor = create(AdvisorConfigSchema);
      const off = await sync(selected);
      draft.content!.advisor = undefined;
      await sync(off);
    } finally {
      await gw.close();
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "advisor Usage is attributed to its own model and deduplicated separately from the primary turn",
  async () => {
    const gw = await startTestGateway();

    try {
      gw.worker.holdTurns = true;
      const project = (await gw.api.createProject({ name: "Advisor usage" })).project!;

      const workspace = (
        await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
      ).workspace!;

      const thread = (
        await gw.api.createThread({
          projectId: project.id,
          workspaceId: workspace.id,
          provider: Provider.CODEX,
          initialMessage: "Wait",
        })
      ).thread!;

      const running = await eventually(
        () => gw.api.getThread({ threadId: thread.id }),
        (response) => response.thread?.status === "running",
      );

      const command = gw.worker.commands.find(
        (item) => item.case === "startTurn" && item.value.thread?.threadId === running.thread?.id,
      );

      if (command?.case !== "startTurn") throw new Error("Expected the primary turn on the worker");
      const { turnId } = command.value;

      const usage = {
        advisor: { provider: Provider.CLAUDE, providerProfileId: "native", model: "advisor-fixture" },
        consultationId: `advisor:${Bun.randomUUIDv7()}`,
        usages: [{ scope: UsageScope.TURN, inputTokens: 29n, outputTokens: 11n }],
      };

      gw.worker.emit(thread.id, turnId, { case: "advisorUsage", value: usage });
      gw.worker.emit(thread.id, turnId, { case: "advisorUsage", value: usage });
      gw.worker.emit(thread.id, turnId, {
        case: "turnFinished",
        value: {
          outcome: TurnOutcome.COMPLETED,
          usage: { scope: UsageScope.TURN, inputTokens: 13n, outputTokens: 5n },
        },
      });

      await eventually(
        () => gw.api.getThread({ threadId: thread.id }),
        (response) => response.thread?.lastTurnStatus === "completed",
      );
      const advisor = await gw.api.getUsageStats({ days: 7, provider: "claude", activityKind: "thread" });
      const primary = await gw.api.getUsageStats({ days: 7, provider: "codex", activityKind: "thread" });
      expect(advisor.totals).toMatchObject({ reports: 1n, inputTokens: 29n, outputTokens: 11n });
      expect(primary.totals).toMatchObject({ reports: 1n, inputTokens: 13n, outputTokens: 5n });
    } finally {
      await gw.close();
    }
  },
  60_000,
);
