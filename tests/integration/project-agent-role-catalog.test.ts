import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { PermissionMode, Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { PROJECT_AGENT_ROLE_DOCUMENTS_CAPABILITY } from "@canopy/domain/release/protocol";
import { tempDirs } from "@canopy/testing";
import { Code, ConnectError } from "@connectrpc/connect";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eventually, failure } from "./support/gateway.ts";
import { git, worktreeFixture } from "./support/worktrees.ts";

const scratch = tempDirs();

const errorCode = (call: Promise<object>) =>
  call.then(
    () => undefined,
    (cause) => ConnectError.from(cause).code,
  );

const source = [
  "---",
  "name: code-review",
  'description: "Review the proposed change."',
  "model: sonnet",
  "effort: medium",
  "tools: Read, Grep",
  "disallowedTools: Write, Edit",
  "skills:",
  "  - reviews:policy",
  "memory: project",
  "---",
  "",
  "Inspect the diff.",
  "",
].join("\n");

describe.skipIf(!dockerAvailable)("the project agent role catalogue", () => {
  let fixture: Awaited<ReturnType<typeof worktreeFixture>>;

  beforeAll(async () => {
    fixture = await worktreeFixture(realpathSync(scratch("canopy-agent-roles-")), {
      capabilities: [PROJECT_AGENT_ROLE_DOCUMENTS_CAPABILITY],
    });
  }, 60_000);
  afterAll(async () => fixture?.close());

  const projectOverride = async (value: boolean | undefined) => {
    const { gw, project } = fixture;
    const settings = (await gw.api.getSettings({})).projects.find((item) => item.projectId === project.id);

    return (
      await gw.api.updateProjectSettings({
        projectId: project.id,
        expectedVersion: settings?.version ?? 0n,
        ...(value === undefined ? { clearAgentRolesEnabled: true } : { agentRolesEnabled: value }),
      })
    ).settings!;
  };

  const accountToggle = async (enabled: boolean) => {
    const { gw } = fixture;
    const { user } = await gw.api.getSettings({});

    return (await gw.api.updateUserSettings({ agentRolesEnabled: enabled, expectedVersion: user!.version })).settings!;
  };

  test("roles are off for older settings and apply enabled, disabled and inherited project values", async () => {
    const { gw, project, workspace, repo, workerId } = fixture;
    const scope = { projectId: project.id };
    const { user } = await gw.api.getSettings({});

    await gw.api.updateUserSettings({
      expectedVersion: user!.version,
      threadDefaults: { permissionMode: PermissionMode.ASK },
    });
    await gw.api.updateProjectSettings({
      projectId: project.id,
      threadDefaults: { provider: Provider.CODEX },
    });

    const assertOff = async () => {
      const result = await errorCode(gw.api.getProjectAgentRoles(scope));
      expect(result).toBe(Code.InvalidArgument);
    };

    const connection = gw.core.link.connections.get(workerId)!;
    const calls = spyOn(connection, "sendCommand");

    try {
      await assertOff();
      expect(await errorCode(gw.api.getProjectAgentRoles({ workspaceId: workspace.id }))).toBe(Code.InvalidArgument);
      expect(
        await errorCode(
          gw.api.saveProjectAgentRole({
            ...scope,
            role: { slug: "blocked", name: "Blocked", description: "Blocked by project settings.", mainAgent: true },
          }),
        ),
      ).toBe(Code.InvalidArgument);
      expect(await errorCode(gw.api.importProjectAgentRole({ ...scope, markdown: source }))).toBe(Code.InvalidArgument);
      const commands = calls.mock.calls.map(([command]) => command.case);
      expect(commands).not.toContain("projectAgentRoles");
      expect(commands).not.toContain("listGitRefs");
    } finally {
      calls.mockRestore();
    }

    const explicit = await projectOverride(true);
    expect(explicit.threadDefaults?.provider).toBe(Provider.CODEX);
    expect((await gw.api.getProjectAgentRoles(scope)).roles).toEqual([]);

    const saved = await gw.api.saveProjectAgentRole({
      ...scope,
      role: { slug: "toggle-example", name: "Toggle", description: "Use when testing the setting.", mainAgent: true },
    });

    const account = await accountToggle(true);
    expect(account.threadDefaults?.permissionMode).toBe(PermissionMode.ASK);

    const changedUser = await gw.api.updateUserSettings({
      expectedVersion: account.version,
      threadDefaults: { permissionMode: PermissionMode.READ_ONLY },
    });

    expect(changedUser.settings?.threadDefaults?.agentRolesEnabled).toBe(true);

    const changedProject = await gw.api.updateProjectSettings({
      projectId: project.id,
      expectedVersion: explicit.version,
      threadDefaults: { provider: Provider.CODEX, permissionMode: PermissionMode.ASK },
    });

    expect(changedProject.settings?.threadDefaults?.agentRolesEnabled).toBe(true);

    const disabled = await projectOverride(false);
    expect(disabled.threadDefaults?.agentRolesEnabled).toBe(false);
    await assertOff();
    expect(existsSync(join(repo, ".agents", "agents", "toggle-example.md"))).toBe(false);

    const inherited = await projectOverride(undefined);
    expect(inherited.threadDefaults?.agentRolesEnabled).toBeUndefined();
    expect((await gw.api.getProjectAgentRoles(scope)).roles.map((role) => role.slug)).toContain(saved.slug);

    await accountToggle(false);
    await assertOff();
    await projectOverride(false);
    await assertOff();
    await projectOverride(true);
    expect((await gw.api.getProjectAgentRoles(scope)).roles.map((role) => role.slug)).toContain(saved.slug);
  });

  test("edits and imports before assigning a workspace, rejecting competing edits from the same revision", async () => {
    const { gw } = fixture;
    const projectId = (await gw.api.createProject({ name: "No workspace" })).project!.id;
    await gw.api.updateProjectSettings({ projectId, agentRolesEnabled: true });
    const imported = await gw.api.importProjectAgentRole({ projectId, markdown: source });

    expect(imported).toMatchObject({
      slug: "code-review",
      model: "sonnet",
      effort: "medium",
      path: "",
      agentToolPolicy: {
        hasTools: true,
        tools: ["Read", "Grep"],
        disallowedTools: ["Write", "Edit"],
        skills: ["reviews:policy"],
      },
    });
    const listing = await gw.api.getProjectAgentRoles({ projectId, metadataOnly: true });

    expect(listing.roles).toEqual([{ ...imported, revision: "", instructions: "" }]);
    expect((await gw.api.getProjectAgentRoles({ projectId, slug: imported.slug })).roles).toEqual([imported]);
    expect(imported.launchError).toContain("memory");
    expect(await gw.api.importProjectAgentRole({ projectId, markdown: source })).toEqual(imported);
    expect(await errorCode(gw.api.importProjectAgentRole({ projectId, markdown: source + "Different." }))).toBe(
      Code.Aborted,
    );

    const update = {
      projectId,
      role: {
        ...imported,
        description: "Review the code before approval.",
        provider: "CLAUDE:native",
        path: "should-never-be-used.md",
        launchError: "",
        agentToolPolicy: undefined,
      },
    };

    const saved = await gw.api.saveProjectAgentRole(update);

    expect(saved.revision).not.toBe(imported.revision);
    expect(saved.agentToolPolicy).toEqual(imported.agentToolPolicy);
    expect(saved.launchError).toBe(imported.launchError);
    expect(saved.path).toBe("");
    expect(await gw.api.saveProjectAgentRole(update)).toEqual(saved);

    const edits = ["First concurrent edit", "Second concurrent edit"].map((description) =>
      gw.api.saveProjectAgentRole({ projectId, role: { ...saved, description } }),
    );

    const results = await Promise.allSettled(edits);
    const committed = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));

    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [ConnectError.from(result.reason).code] : [],
    );

    expect(errors).toEqual([Code.Aborted]);
    expect(committed).toHaveLength(1);
    expect(committed[0]!.revision).not.toBe(saved.revision);
    expect((await gw.api.getProjectAgentRoles({ projectId })).roles).toEqual(committed);

    const otherProjectId = (await gw.api.createProject({ name: "Independent roles" })).project!.id;
    await gw.api.updateProjectSettings({ projectId: otherProjectId, agentRolesEnabled: true });
    expect((await gw.api.getProjectAgentRoles({ projectId: otherProjectId })).roles).toEqual([]);
    const other = await gw.api.importProjectAgentRole({ projectId: otherProjectId, markdown: source });
    expect(other.description).toBe("Review the proposed change.");
    const slug = imported.slug;
    expect(await errorCode(gw.api.deleteProjectAgentRole({ projectId, slug, revision: saved.revision }))).toBe(
      Code.Aborted,
    );
    expect((await gw.api.getProjectAgentRoles({ projectId })).roles).toEqual(committed);
    await gw.api.deleteProjectAgentRole({ projectId, slug, revision: committed[0]!.revision });
    expect((await gw.api.getProjectAgentRoles({ projectId })).roles).toEqual([]);
    expect((await gw.api.getProjectAgentRoles({ projectId: otherProjectId })).roles).toEqual([other]);
  });

  test("silently completes role import for a worktree removed outside Canopy", async () => {
    const { gw, project, workspace, repo } = fixture;
    await projectOverride(true);
    const thread = await fixture.tree();
    const id = thread.worktree!.id;
    await fixture.sql(
      (sql) => sql`INSERT INTO project_agent_role_legacy_sources(id, workspace_id, worktree_id, checkout)
        VALUES (${id}::uuid, ${workspace.id}::uuid, ${id}::uuid, ${thread.cwd})`,
    );
    git(repo, "worktree", "remove", thread.cwd);

    const catalogue = await gw.api.getProjectAgentRoles({ projectId: project.id });
    expect(catalogue.issues).toEqual([]);

    const checkpoints = await fixture.sql(
      (sql) => sql`SELECT completed FROM project_agent_role_legacy_sources WHERE id=${id}::uuid`,
    );

    expect(checkpoints).toEqual([{ completed: true }]);
  }, 30_000);

  test("adopts existing checkout and worktree files after reconnect and preserves edits made offline", async () => {
    const { gw, project, workspace, repo, dir, workerId } = fixture;
    const projectId = project.id;
    await projectOverride(true);
    const thread = await fixture.tree();
    const worktreeId = thread.worktree!.id;
    const root = join(repo, ".agents", "agents");
    const nested = join(thread.cwd, ".agents", "agents", "release");
    mkdirSync(root, { recursive: true });
    mkdirSync(nested, { recursive: true });
    const release = "---\nname: Release\ndescription: Review releases.\ntools: []\n---\nReview before release.\n";
    writeFileSync(join(root, "code-review.md"), source);
    writeFileSync(join(root, "shadowed.md"), source);
    writeFileSync(join(root, "retired.md"), source);
    writeFileSync(join(thread.cwd, ".agents", "agents", "code-review.md"), source);
    writeFileSync(join(nested, "agent.md"), release);

    if (process.platform !== "win32") {
      const outside = join(dir, "outside");
      mkdirSync(outside);
      writeFileSync(join(outside, "private.md"), source);
      symlinkSync(join(outside, "private.md"), join(root, "private.md"));
      symlinkSync(outside, join(root, "external"), "dir");
    }

    // These checkouts existed at upgrade. Later workspaces have no pending source.
    await fixture.sql(
      (sql) => sql`
      INSERT INTO project_agent_role_legacy_sources(id, workspace_id, worktree_id, checkout) VALUES
        (${workspace.id}::uuid, ${workspace.id}::uuid, NULL, ${repo}),
        (${worktreeId}::uuid, ${workspace.id}::uuid, ${worktreeId}::uuid, ${thread.cwd})`,
    );
    fixture.disconnect();

    const offline = await eventually(
      () => gw.api.getOverview({}),
      (result) => result.workers.some((worker) => worker.id === workerId && !worker.online),
    );

    expect(offline.workers.find((worker) => worker.id === workerId)?.online).toBe(false);
    const pinned = await gw.api.importProjectAgentRole({ projectId, slug: "shadowed", markdown: release });

    const edited = await gw.api.saveProjectAgentRole({
      projectId,
      role: { ...pinned, instructions: "Edited while offline." },
    });

    const retired = await gw.api.importProjectAgentRole({ projectId, slug: "retired", markdown: source });
    await gw.api.deleteProjectAgentRole({ projectId, slug: retired.slug, revision: retired.revision });
    const beforeReconnect = await gw.api.getProjectAgentRoles({ workspaceId: workspace.id });
    expect(beforeReconnect.roles).toContainEqual(edited);
    expect(beforeReconnect.roles.map((role) => role.slug)).not.toContain("code-review");

    await fixture.connect();
    const adopted = await gw.api.getProjectAgentRoles({ projectId });
    expect(adopted.roles).toContainEqual(edited);
    expect(adopted.roles.some((role) => role.slug === retired.slug)).toBe(false);
    const reviews = adopted.roles.filter((role) => role.slug === "code-review");
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({
      model: "sonnet",
      instructions: expect.stringContaining("Inspect the diff."),
      launchError: expect.stringContaining("memory"),
      agentToolPolicy: {
        hasTools: true,
        tools: ["Read", "Grep"],
        disallowedTools: ["Write", "Edit"],
        skills: ["reviews:policy"],
      },
    });
    expect(adopted.roles.find((role) => role.slug === "release")).toMatchObject({
      instructions: expect.stringContaining("Review before release."),
      agentToolPolicy: { hasTools: true, tools: [] },
    });
    const issueSlugs = adopted.issues.map((issue) => issue.slug);
    expect(issueSlugs).toContain("shadowed");
    expect(issueSlugs).not.toContain("code-review");

    if (process.platform !== "win32") {
      expect(issueSlugs).toEqual(expect.arrayContaining(["private", "external"]));
      expect(adopted.roles.map((role) => role.slug)).not.toContain("private");
    }

    const revised = await gw.api.saveProjectAgentRole({
      threadId: thread.id,
      role: { ...reviews[0]!, description: "Updated project instructions." },
    });

    const listing = await gw.api.getProjectAgentRoles({ workspaceId: workspace.id, worktreeId });
    expect(listing.roles).toContainEqual(revised);
    expect(revised.launchError).toContain("memory");
    expect(revised.agentToolPolicy).toEqual(reviews[0]!.agentToolPolicy);
    expect(readFileSync(join(root, "code-review.md"), "utf8")).toBe(source);
    expect(readFileSync(join(root, "shadowed.md"), "utf8")).toBe(source);
    expect(readFileSync(join(root, "retired.md"), "utf8")).toBe(source);
    expect(readFileSync(join(nested, "agent.md"), "utf8")).toBe(release);
    writeFileSync(join(nested, "agent.md"), release.replace("Review before release.", "Later Git edit."));
    expect((await gw.api.getProjectAgentRoles({ threadId: thread.id })).roles).toEqual(listing.roles);
  }, 30_000);

  test("refuses foreign projects and workspaces even when they use the same worker", async () => {
    const { gw, project, workspace, workerId, dir } = fixture;
    await projectOverride(true);
    const otherOwner = Bun.randomUUIDv7();
    const otherProject = Bun.randomUUIDv7();
    const otherWorkspace = Bun.randomUUIDv7();
    const checkout = join(dir, "foreign-checkout");
    mkdirSync(checkout);
    await fixture.sql(
      (sql) => sql`
      INSERT INTO users(id,email,display_name,role)
      VALUES(${otherOwner}::uuid,'other-role-owner@example.test','Other','user')`,
    );
    await fixture.sql(
      (sql) => sql`
      INSERT INTO projects(id,owner_user_id,name,slug)
      VALUES(${otherProject}::uuid,${otherOwner}::uuid,'Foreign','foreign')`,
    );
    await fixture.sql(
      (sql) => sql`
      INSERT INTO project_workspaces(id,project_id,worker_id,root_path)
      VALUES(${otherWorkspace}::uuid,${otherProject}::uuid,${workerId}::uuid,${checkout})`,
    );

    await fixture.sql(
      (sql) => sql`INSERT INTO project_settings (project_id, settings, version, updated_by)
      VALUES (${otherProject}::uuid, '{"threadDefaults":{"agentRolesEnabled":true}}'::jsonb, 1, ${otherOwner}::uuid)`,
    );

    expect(await failure(gw.api.getProjectAgentRoles({ workspaceId: otherWorkspace }))).toContain(
      "workspace not found",
    );
    expect(await errorCode(gw.api.updateProjectSettings({ projectId: otherProject, agentRolesEnabled: true }))).toBe(
      Code.NotFound,
    );
    expect(await errorCode(gw.api.getProjectAgentRoles({ projectId: otherProject }))).toBe(Code.InvalidArgument);
    expect(await errorCode(gw.api.importProjectAgentRole({ projectId: otherProject, markdown: source }))).toBe(
      Code.InvalidArgument,
    );
    expect(
      await failure(gw.api.getProjectAgentRoles({ projectId: otherProject, workspaceId: workspace.id })),
    ).toContain("The workspace is not in this project.");
    expect(
      await failure(
        gw.api.importProjectAgentRole({
          projectId: project.id,
          workspaceId: otherWorkspace,
          markdown: source,
        }),
      ),
    ).toContain("workspace not found");
    expect(existsSync(join(checkout, ".agents"))).toBe(false);
  });
});
