import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { PermissionMode, Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { PROJECT_AGENT_ROLES_CAPABILITY } from "@canopy/domain/release/protocol";
import { tempDirs } from "@canopy/testing";
import { Code, ConnectError } from "@connectrpc/connect";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { worktreeFixture } from "./support/worktrees.ts";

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

describe.skipIf(!dockerAvailable)("project agent roles on the worker link", () => {
  let fixture: Awaited<ReturnType<typeof worktreeFixture>>;

  beforeAll(async () => {
    fixture = await worktreeFixture(realpathSync(scratch("canopy-agent-roles-")), {
      capabilities: [PROJECT_AGENT_ROLES_CAPABILITY, "git_worktree_discovery"],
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
    const scope = { workspaceId: workspace.id };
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
      expect(await errorCode(gw.api.getProjectAgentRoles({ ...scope, worktreeId: Bun.randomUUIDv7() }))).toBe(
        Code.InvalidArgument,
      );
      expect(
        await errorCode(
          gw.api.saveProjectAgentRole({
            ...scope,
            role: { slug: "blocked", name: "Blocked", description: "Would write a file.", mainAgent: true },
          }),
        ),
      ).toBe(Code.InvalidArgument);
      expect(await errorCode(gw.api.importProjectAgentRole({ ...scope, markdown: source }))).toBe(Code.InvalidArgument);
      const commands = calls.mock.calls.map(([command]) => command.case);
      expect(commands).not.toContain("projectAgentRoles");
      expect(commands).not.toContain("listGitRefs");
      expect(existsSync(join(repo, ".agents"))).toBe(false);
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
    expect(readFileSync(join(repo, saved.path), "utf8")).toContain("name: Toggle");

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

  test("imports plugin Markdown and preserves uneditable requirements across a revision-checked retry", async () => {
    await projectOverride(true);
    const { gw, workspace, repo } = fixture;
    const scope = { workspaceId: workspace.id };
    const imported = await gw.api.importProjectAgentRole({ ...scope, markdown: source });
    const path = join(repo, ".agents", "agents", "code-review.md");

    expect(imported).toMatchObject({
      slug: "code-review",
      model: "sonnet",
      effort: "medium",
      path: ".agents/agents/code-review.md",
      agentToolPolicy: {
        hasTools: true,
        tools: ["Read", "Grep"],
        disallowedTools: ["Write", "Edit"],
        skills: ["reviews:policy"],
      },
    });
    expect(imported.launchError).toContain("memory");
    expect(readFileSync(path, "utf8")).toBe(source);
    expect(await gw.api.importProjectAgentRole({ ...scope, markdown: source })).toEqual(imported);

    const update = {
      ...scope,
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
    expect(readFileSync(path, "utf8")).toContain("memory: project");
    expect(readFileSync(path, "utf8")).toContain("\ncanopy:\n  provider:");
    expect(existsSync(join(repo, "should-never-be-used.md"))).toBe(false);
    expect(await gw.api.saveProjectAgentRole(update)).toEqual(saved);

    writeFileSync(path, source.replace("Inspect the diff.", "External edit."));
    expect(await errorCode(gw.api.saveProjectAgentRole(update))).toBe(Code.Aborted);
    expect(readFileSync(path, "utf8")).toContain("External edit.");
  });

  test("reads the registered worktree and its thread without substituting the project checkout", async () => {
    await projectOverride(true);
    const { gw, workspace, repo } = fixture;
    const base = { workspaceId: workspace.id };
    const thread = await fixture.tree();
    const scope = { ...base, worktreeId: thread.worktree!.id };

    await gw.api.saveProjectAgentRole({
      ...scope,
      role: { slug: "build-role", name: "Build", description: "Build the worktree.", subagent: true },
    });

    const nested = join(thread.cwd, ".agents", "agents", "release");
    mkdirSync(nested);
    writeFileSync(join(nested, "agent.md"), "---\nname: Release\ndescription: Review releases.\ntools: []\n---\n");

    expect((await gw.api.getProjectAgentRoles(scope)).roles.map((role) => role.slug)).toEqual([
      "build-role",
      "release",
    ]);
    expect((await gw.api.getProjectAgentRoles({ threadId: thread.id })).roles).toContainEqual(
      expect.objectContaining({
        slug: "release",
        path: ".agents/agents/release/agent.md",
        agentToolPolicy: expect.objectContaining({ hasTools: true, tools: [] }),
      }),
    );
    expect((await gw.api.getProjectAgentRoles(base)).roles.map((role) => role.slug)).not.toContain("build-role");
    expect(existsSync(join(repo, ".agents", "agents", "build-role.md"))).toBe(false);
  }, 30_000);

  test.skipIf(process.platform === "win32")(
    "rejects role file and directory links outside the authorized checkout",
    async () => {
      await projectOverride(true);
      const { gw, repo, workspace, dir } = fixture;
      const roles = join(repo, ".agents", "agents");
      mkdirSync(roles, { recursive: true });
      const outside = join(dir, "outside");
      mkdirSync(outside);
      const privateRole = join(outside, "private.md");
      writeFileSync(privateRole, source);
      symlinkSync(privateRole, join(roles, "private.md"));
      symlinkSync(outside, join(roles, "external"), "dir");

      const scope = { workspaceId: workspace.id };
      const found = await gw.api.getProjectAgentRoles(scope);

      expect(found.roles.map((role) => role.slug)).not.toContain("private");
      expect(found.issues.map((issue) => issue.slug)).toEqual(expect.arrayContaining(["private", "external"]));
      expect(await errorCode(gw.api.importProjectAgentRole({ ...scope, slug: "private", markdown: source }))).toBe(
        Code.InvalidArgument,
      );
      expect(readFileSync(privateRole, "utf8")).toBe(source);
    },
  );

  test("refuses a project workspace owned by someone else even on the same worker", async () => {
    const { gw, workerId, dir } = fixture;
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

    expect(
      await gw.api
        .getProjectAgentRoles({ workspaceId: otherWorkspace })
        .catch((error) => ConnectError.from(error).rawMessage),
    ).toBe("workspace not found");
    expect(await errorCode(gw.api.updateProjectSettings({ projectId: otherProject, agentRolesEnabled: true }))).toBe(
      Code.NotFound,
    );
    expect(await errorCode(gw.api.importProjectAgentRole({ workspaceId: otherWorkspace, markdown: source }))).toBe(
      Code.InvalidArgument,
    );
    expect(existsSync(join(checkout, ".agents"))).toBe(false);
  });
});
