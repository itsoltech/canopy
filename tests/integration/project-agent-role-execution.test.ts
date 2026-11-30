import { describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { MentionKind, ModelInfoSchema, PermissionMode, ProfileModelsSchema, Provider, ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { PROJECT_AGENT_TOOL_POLICY_CAPABILITY } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { eventually, failure, SCRIPTED_MODELS, startTestGateway, type TestGateway } from "./support/gateway.ts";
import { commit, git, worktreeFixture } from "./support/worktrees.ts";

const disabled = "Project agent roles are disabled.";

const namedMention = {
  text: "@Code reviewer",
  mentions: [{ kind: MentionKind.AGENT_ROLE, name: "reviewer", label: "Code reviewer", start: 0, end: 14 }],
};

function roleOverride(gw: TestGateway, projectId: string, expectedVersion: bigint, agentRolesEnabled: boolean) {
  return gw.api.updateProjectSettings({ projectId, expectedVersion, threadDefaults: { agentRolesEnabled } });
}

async function expectRoleGatesOff(gw: TestGateway, parent: ui.Thread) {
  const { projectId, workspaceId, id: threadId } = parent;
  const catalogue = await gw.worker.callTool({ threadId, tool: "list_agents", args: {} });
  expect(catalogue.isError, catalogue.content).toBe(false);
  expect(JSON.parse(catalogue.resultJson)).not.toHaveProperty("project_roles");
  expect(catalogue.resultJson).not.toContain("project role");

  expect(await failure(gw.api.createThread({ projectId, workspaceId, agentRole: "reviewer" }))).toContain(disabled);
  expect(
    await failure(gw.api.createThread({ projectId, workspaceId, parentThreadId: threadId, agentRole: "reviewer" })),
  ).toContain(disabled);
  expect(
    await failure(
      gw.api.createThread({
        projectId,
        workspaceId,
        initialMessage: namedMention.text,
        initialMentions: namedMention.mentions,
        workspaceMode: ui.WorkspaceMode.NEW_WORKTREE,
      }),
    ),
  ).toContain(disabled);
  expect(
    await failure(gw.api.sendMessage({ threadId, delivery: ui.MessageDelivery.QUEUE, ...namedMention })),
  ).toContain(disabled);

  const denied = await gw.worker.callTool({
    threadId,
    tool: "spawn_thread",
    args: { title: "Named task", prompt: "Review the change.", role: "reviewer", workspace_mode: "new_worktree" },
  });

  expect(denied.isError).toBe(true);
  expect(denied.content).toContain(disabled);

  gw.worker.holdTurns = true;
  const running = (await gw.api.sendMessage({ threadId, text: "Hold this turn." })).turn!;

  try {
    expect(await eventually(async () => gw.worker.started.get(running.id), Boolean)).toBeDefined();

    const queued = (
      await gw.api.sendMessage({ threadId, text: "Keep this queued.", delivery: ui.MessageDelivery.QUEUE })
    ).turn!;

    const edit = await failure(
      gw.api.editQueuedTurn({ turnId: queued.id, expectedRevision: queued.revision, ...namedMention }),
    );

    expect(edit).toContain(disabled);
    await gw.api.deleteQueuedTurn({ turnId: queued.id });
  } finally {
    gw.worker.holdTurns = false;
    gw.worker.finish(threadId, running.id);
  }

  const adhoc = await gw.worker.callTool({
    threadId,
    tool: "spawn_thread",
    args: { title: "Ad hoc task", prompt: "Review the change.", instructions: "Inspect the worktree.", notify: false },
  });

  expect(adhoc.isError, adhoc.content).toBe(false);
  const { thread_id: sideId } = JSON.parse(adhoc.resultJson);
  const side = await gw.worker.createdThread(sideId);
  expect(side?.instructions).toContain("Inspect the worktree.");
  expect((await gw.api.getThread({ threadId: sideId })).thread?.agentRole).toBe("");
}

describe.skipIf(!dockerAvailable)("project agent role execution", () => {
  test("discovers roles, delivers explicit mentions, and pins the resolved role on delegation", async () => {
    const gw = await startTestGateway({
      worker: {
        claude: true,
        hello: { capabilities: [PROJECT_AGENT_TOOL_POLICY_CAPABILITY] },
        models: [
          ...SCRIPTED_MODELS.map((catalogue) => {
            const configured = create(ProfileModelsSchema, catalogue);
            configured.models.push(create(ModelInfoSchema, { id: "shared-model" }));

            return configured;
          }),
          {
            provider: Provider.CLAUDE,
            profileId: "native",
            models: [
              {
                id: "claude-sonnet-5",
                aliases: ["sonnet"],
                isDefault: true,
                efforts: ["medium", "high"],
                defaultEffort: "medium",
              },
              { id: "shared-model", efforts: ["high"], defaultEffort: "high" },
            ],
          },
        ],
      },
    });

    let activeGateway: TestGateway | undefined = gw;

    try {
      const projectId = (await gw.api.createProject({ name: "Roles" })).project!.id;

      const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/app" }))
        .workspace!.id;

      const parent = (await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!;
      await gw.worker.createdThread(parent.id);
      await expectRoleGatesOff(gw, parent);
      const enabled = (await roleOverride(gw, projectId, 0n, true)).settings!;

      const reviewer = await gw.api.saveProjectAgentRole({
        projectId,
        role: {
          slug: "reviewer",
          name: "Code reviewer",
          description: "Review code",
          model: "sonnet",
          effort: "high",
          instructions: "Snapshot version A",
          mainAgent: true,
          subagent: true,
        },
      });

      const defaultsForRole = { description: "Review code", mainAgent: true, subagent: true };

      for (const role of [
        { slug: "tester", name: "Tester", instructions: "Unrelated instructions" },
        { slug: "portable", name: "Portable", model: "shared-model", effort: "high" },
        { slug: "effort-only", name: "Effort only", effort: "ultra" },
      ])
        await gw.api.saveProjectAgentRole({ projectId, role: { ...defaultsForRole, ...role } });

      await gw.api.importProjectAgentRole({
        projectId,
        slug: "restricted",
        markdown: [
          "---",
          "name: Restricted reader",
          "description: Read the proposed change",
          "provider: CLAUDE:native",
          "subagent: false",
          "tools: Read",
          "model: sonnet",
          "effort: high",
          "---",
          "Review with read access.",
        ].join("\n"),
      });

      const catalogue = await gw.worker.callTool({ threadId: parent.id, tool: "list_agents", args: {} });
      expect(catalogue.isError, catalogue.content).toBe(false);
      expect(JSON.parse(catalogue.resultJson)).toMatchObject({
        project_roles: expect.arrayContaining([
          expect.objectContaining({ slug: "reviewer", description: "Review code" }),
          expect.objectContaining({ slug: "tester" }),
          expect.objectContaining({ slug: "portable" }),
          expect.objectContaining({ slug: "effort-only" }),
        ]),
      });
      expect(catalogue.resultJson).not.toContain("Snapshot version A");
      expect(catalogue.resultJson).not.toContain("restricted");

      const sent = await gw.api.sendMessage({
        threadId: parent.id,
        text: "@Code reviewer and @Tester, check @README.md",
        mentions: [
          { kind: MentionKind.AGENT_ROLE, name: "reviewer", label: "Code reviewer", start: 0, end: 14 },
          { kind: MentionKind.AGENT_ROLE, name: "tester", label: "Tester", start: 19, end: 26 },
          { kind: MentionKind.FILE, name: "README.md", start: 34, end: 44 },
        ],
      });

      const turnId = sent.turn!.id;

      const delivered = await eventually(
        async () => gw.worker.started.get(turnId),
        (input) => Boolean(input),
      );

      expect(delivered?.text).toContain("passing its slug as role.\n- reviewer\n- tester");
      expect(delivered?.mentions.map((mention) => [mention.kind, mention.name])).toEqual([
        [MentionKind.AGENT_ROLE, "reviewer"],
        [MentionKind.AGENT_ROLE, "tester"],
        [MentionKind.FILE, "README.md"],
      ]);

      const spawned = await gw.worker.callTool({
        threadId: parent.id,
        tool: "spawn_thread",
        args: { title: "Review a change", prompt: "Review this change.", role: "reviewer", notify: false },
      });

      expect(spawned.isError, spawned.content).toBe(false);
      const child = JSON.parse(spawned.resultJson);
      expect(child).toMatchObject({ model: "sonnet", effort: "high", provider: "claude/native", role: "reviewer" });
      const started = await gw.worker.createdThread(child.thread_id);
      expect(started?.instructions).toContain("Snapshot version A");
      expect(started?.instructions).not.toContain("Unrelated instructions");
      expect((await gw.api.getThread({ threadId: child.thread_id })).thread?.agentRole).toBe("reviewer");

      await gw.api.saveProjectAgentRole({
        projectId,
        role: { ...reviewer, instructions: "Snapshot version B", subagent: false },
      });
      const defaults = (await gw.api.getSettings({})).user!;
      await gw.api.updateUserSettings({
        expectedVersion: defaults.version,
        threadDefaults: { agentRolesEnabled: true },
      });
      const turnedOff = (await roleOverride(gw, projectId, enabled.version, false)).settings!;
      expect(await failure(gw.api.sendMessage({ threadId: parent.id, ...namedMention }))).toContain(disabled);
      const noRoles = await gw.worker.callTool({ threadId: parent.id, tool: "list_agents", args: {} });
      expect(noRoles.isError, noRoles.content).toBe(false);
      expect(JSON.parse(noRoles.resultJson)).not.toHaveProperty("project_roles");
      const reply = await gw.api.sendMessage({ threadId: child.thread_id, text: "Continue the review." });

      const resumed = await eventually(
        async () =>
          gw.worker.commands.find((command) => command.case === "startTurn" && command.value.turnId === reply.turn?.id),
        (command) => Boolean(command),
      );

      const spec = resumed?.case === "startTurn" ? resumed.value.thread : undefined;
      expect(spec?.instructions).toContain("Snapshot version A");
      expect(spec?.instructions).not.toContain("Snapshot version B");
      await roleOverride(gw, projectId, turnedOff.version, true);

      const sameProvider = await gw.worker.callTool({
        threadId: parent.id,
        tool: "spawn_thread",
        args: { title: "Run portable task", prompt: "Check the status.", role: "portable", notify: false },
      });

      expect(sameProvider.isError, sameProvider.content).toBe(false);
      expect(JSON.parse(sameProvider.resultJson)).toMatchObject({
        model: "shared-model",
        effort: "",
        provider: "codex/native",
      });

      const explicitNoEffort = (
        await gw.api.createThread({
          projectId,
          workspaceId,
          provider: Provider.CODEX,
          providerProfileId: "native",
          agentRole: "effort-only",
          model: "shared-model",
          effort: "",
        })
      ).thread!;

      expect(explicitNoEffort).toMatchObject({ agentRole: "effort-only", model: "shared-model", effort: "" });
      await gw.worker.createdThread(explicitNoEffort.id);

      const invalidDefault = await gw.worker.callTool({
        threadId: parent.id,
        tool: "spawn_thread",
        args: { title: "Use current model", prompt: "Check the status.", role: "effort-only", notify: false },
      });

      expect(invalidDefault.isError).toBe(true);
      expect(invalidDefault.content).toContain('supports low, medium, high, xhigh effort, not "ultra"');

      const stale = await failure(
        gw.api.sendMessage({
          threadId: parent.id,
          text: "@Code reviewer",
          mentions: [{ kind: MentionKind.AGENT_ROLE, name: "reviewer", label: "Code reviewer", start: 0, end: 14 }],
        }),
      );

      expect(stale).toContain('Project role "Code reviewer" is unavailable for this type of thread');

      const selection = { projectId, workspaceId, agentRole: "restricted", permissionMode: PermissionMode.READ_ONLY };
      const incompatible = await failure(gw.api.createThread({ ...selection, provider: Provider.CODEX }));
      expect(incompatible).toContain("requires a Claude agent");

      const reader = (await gw.api.createThread(selection)).thread!;
      expect(reader).toMatchObject({
        agentRole: "restricted",
        provider: Provider.CLAUDE,
        permissionMode: PermissionMode.READ_ONLY,
        model: "sonnet",
        effort: "high",
      });
      await gw.worker.createdThread(reader.id);

      const created = gw.worker.commands.find(
        (command) => command.case === "createThread" && command.value.thread?.threadId === reader.id,
      );

      expect(created?.case === "createThread" && created.value.thread?.agentToolPolicy).toMatchObject({
        hasTools: true,
        tools: ["Read"],
      });

      const blocked = await gw.worker.callTool({
        threadId: reader.id,
        tool: "spawn_thread",
        args: { title: "Delegate", prompt: "Take over this task." },
      });

      expect(blocked.isError).toBe(true);
      expect(blocked.content).toContain("tool allowlist excludes platform tools");

      await gw.close(true);
      activeGateway = undefined;
      activeGateway = await startTestGateway({ storage: gw, worker: { models: gw.worker.models, claude: true } });
      const missingPolicySupport = await failure(activeGateway.api.createThread(selection));
      expect(missingPolicySupport).toContain("Update this worker to apply the project role's tools or skills");
      const catalogueAfterRestart = await activeGateway.api.getProjectAgentRoles({ projectId });
      expect(catalogueAfterRestart.roles.find((role) => role.slug === "reviewer")).toMatchObject({
        instructions: expect.stringContaining("Snapshot version B"),
        subagent: false,
      });
      expect(catalogueAfterRestart.roles.find((role) => role.slug === "restricted")?.agentToolPolicy).toMatchObject({
        hasTools: true,
        tools: ["Read"],
      });
    } finally {
      if (activeGateway) await activeGateway.close();
      else await gw.pg.stop();
    }
  }, 45_000);

  test("workers and worktrees launch the project definition even when the chosen branch has another copy", async () => {
    const fixture = await worktreeFixture(tempDir("canopy-role-worktree-"));

    try {
      const settings = (await fixture.gw.api.getSettings({})).user!;
      await fixture.gw.api.updateUserSettings({
        expectedVersion: settings.version,
        threadDefaults: { agentRolesEnabled: true },
      });
      const advisor = { provider: Provider.CODEX, model: "gpt-6.1-sol" };
      await fixture.gw.api.updateProjectSettings({
        projectId: fixture.project.id,
        expectedVersion: 0n,
        threadDefaults: { advisor },
      });

      const otherWorkspace = (
        await fixture.gw.api.createWorkspace({
          projectId: fixture.project.id,
          workerId: fixture.gw.workerId,
          rootPath: "/repo/roles",
        })
      ).workspace!;

      const saved = await fixture.gw.api.saveProjectAgentRole({
        workspaceId: otherWorkspace.id,
        role: {
          slug: "reviewer",
          name: "Code reviewer",
          description: "Review the diff",
          provider: "CODEX:native",
          instructions: "Project instructions",
          mainAgent: true,
        },
      });

      expect((await fixture.gw.api.getProjectAgentRoles({ workspaceId: fixture.workspace.id })).roles).toEqual([saved]);

      const roleFile = ".agents/agents/reviewer.md";
      mkdirSync(join(fixture.repo, ".agents", "agents"), { recursive: true });
      git(fixture.repo, "checkout", "-qb", "role-target");
      commit(
        fixture.repo,
        roleFile,
        "---\nname: Code reviewer\ndescription: Review the diff\ncanopy:\n  provider: codex:native\n---\nTarget branch instructions\n",
      );
      git(fixture.repo, "checkout", "-q", "main");

      const created = (
        await fixture.gw.api.createThread({
          projectId: fixture.project.id,
          workspaceId: fixture.workspace.id,
          workspaceMode: ui.WorkspaceMode.NEW_WORKTREE,
          baseRef: "role-target",
          agentRole: "reviewer",
          clientRequestId: crypto.randomUUID(),
          permissionMode: PermissionMode.ASK,
        })
      ).thread!;

      expect(created).toMatchObject({ agentRole: "reviewer", provider: Provider.CODEX, advisor });
      expect(git(created.cwd, "rev-parse", "HEAD")).toBe(git(fixture.repo, "rev-parse", "role-target"));

      const spec = await fixture.gw.runtime.runPromise(
        GatewayStore.use((store) => store.thread(created.id).pipe(Effect.map(store.threadSpec))),
      );

      expect(spec.instructions).toContain("Project instructions");
      expect(spec.instructions).not.toContain("Target branch instructions");
      await fixture.settled(created);
    } finally {
      await fixture.close();
    }
  }, 45_000);
});
