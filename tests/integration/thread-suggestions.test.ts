import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { MentionSchema, Provider, type connectors, type Mention, type ui } from "@canopy/contracts";
import { issueMention, mentionPlaceholder } from "@canopy/domain";
import { objectOf } from "@canopy/domain/json";
import { GatewayStore } from "@canopy/gateway/store";
import { Code, ConnectError } from "@connectrpc/connect";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import * as mcp from "../../apps/gateway/src/bots/mcp.ts";
import { verifyLinearSuggestionProject } from "../../apps/gateway/src/connectors/thread-suggestion-providers.ts";
import { fakeConnector } from "./support/connector.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { connectGitHub } from "./support/github-pr.ts";
import { readFixture } from "./support/github-read.ts";

describe("new thread suggestions", () => {
  const externalProject = "62c8e019-2584-4be8-9eb1-7e4d875ec07d";
  const githubUrl = "https://github.com/itsoltech/canopy/issues/29";
  const linearUrl = "https://linear.app/work/issue/LIN-42";
  const githubReads: object[] = [];
  let projectResponse: ((id: number | undefined) => Response | Promise<Response>) | undefined;

  const github = readFixture(
    (query, variables) => {
      if (!query.includes("CanopyThreadSuggestion")) return;
      githubReads.push(variables);

      return Response.json({
        data: {
          repository: {
            databaseId: 777,
            issues: { nodes: [{ number: 29, title: "Restore sidebar focus", state: "OPEN", url: githubUrl }] },
          },
        },
      });
    },
    (request, user) => {
      if (new URL(request.url).pathname !== "/user/installations") return;

      return Response.json({
        total_count: 1,
        installations: [
          {
            id: user,
            account: { login: "itsoltech", type: "Organization" },
            repository_selection: "selected",
            permissions: { contents: "write", issues: "write", pull_requests: "write" },
            suspended_at: null,
          },
        ],
      });
    },
  );

  const linear = fakeConnector({
    response: (method, id) => {
      if (method === "tools/call" && projectResponse) return projectResponse(id);

      if (method !== "tools/list") return;

      return Response.json({
        jsonrpc: "2.0",
        id,
        result: {
          tools: [
            {
              name: "get_project",
              annotations: { readOnlyHint: true },
              inputSchema: { type: "object", properties: { query: { type: "string" } } },
            },
            {
              name: "list_issues",
              annotations: { readOnlyHint: true },
              inputSchema: {
                type: "object",
                properties: {
                  project: { type: "string" },
                  assignee: { type: "string" },
                  limit: { type: "number" },
                  includeArchived: { type: "boolean" },
                },
              },
            },
          ],
        },
      });
    },
    call: (name, args) => {
      if (name === "get_project") return objectOf(args)["query"] === externalProject ? { id: externalProject } : {};

      return {
        issues: [
          {
            id: "06b469f8-fb84-482a-9f08-bcf402ef1c17",
            identifier: "LIN-42",
            projectId: externalProject,
            title: "Restore draft sync",
            description: "Internal notes that should stay out of the suggestion",
            status: "Todo",
            priority: 1,
            url: linearUrl,
          },
        ],
      };
    },
  });

  const unrelated = fakeConnector();
  let gw: ScriptedTestGateway;
  let projectId: string;
  let workspaceId: string;
  let account: connectors.ConnectorAccount;
  let githubAccountId: string;

  async function grant(target: connectors.ConnectorAccount, projectIds: string[]) {
    return (
      await gw.api.setConnectorAccess({
        accountId: target.id,
        expectedRevision: target.revision,
        allProjects: false,
        projectIds,
      })
    ).account!;
  }

  async function saveConnector(name: string, fixture: ReturnType<typeof fakeConnector>) {
    return (
      await gw.api.saveConnectorAccount({
        connectorType: "linear",
        name,
        url: fixture.url,
        authKind: "headers",
        token: fixture.secret,
      })
    ).account!;
  }

  const suggest = () => gw.api.getNewThreadSuggestion({ workspaceId });
  const projectSettings = async () => (await gw.api.getSettings({})).projects.find((p) => p.projectId === projectId);

  const waitForTurn = (threadId: string, turnId: string, status: string) =>
    eventually(
      async () =>
        (await gw.runtime.runPromise(GatewayStore.use((s) => s.turnsOf(threadId)))).find((turn) => turn.id === turnId)
          ?.status,
      (current) => current === status,
    );

  async function configure(
    threadSuggestions: MessageInitShape<typeof ui.ThreadSuggestionSettingsSchema>,
    signal?: AbortSignal,
  ) {
    const settings = await projectSettings();

    return gw.api.updateProjectSettings(
      { projectId, expectedVersion: settings?.version ?? 0n, threadSuggestions },
      signal ? { signal } : undefined,
    );
  }

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({
      github: github.options,
      worker: { hello: { capabilities: ["workspace_origin"] } },
    });
    gw.worker.handlers.set("readWorkspaceOrigin", (_request, reply) =>
      reply(true, { workspaceOrigin: "github.com/itsoltech/canopy" }),
    );
    githubAccountId = await connectGitHub(gw, github);
    projectId = (await gw.api.createProject({ name: "Suggestions" })).project!.id;
    workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo" })).workspace!.id;
    account = await grant(await saveConnector("Selected Linear", linear), [projectId]);
    await grant(await saveConnector("Unrelated Linear", unrelated), [projectId]);
  }, 60_000);

  afterAll(async () => {
    await gw?.close();
    await github.close();
    await linear.close();
    await unrelated.close();
  });

  test("only reads configured project sources and shares a warm suggestion", async () => {
    expect((await suggest()).issue).toBeUndefined();
    expect(githubReads).toHaveLength(0);
    expect(linear.calls).toHaveLength(0);

    const unavailableProject = "ec56c309-ebc7-4b36-9762-d8d9a83ae586";

    const unavailable = await configure({ linearAccountId: account.id, linearProjectId: unavailableProject }).then(
      () => undefined,
      (cause) => ConnectError.from(cause),
    );

    expect(unavailable?.code).toBe(Code.Unavailable);
    expect(unavailable?.rawMessage).toContain("Check the project UUID and account access. Try saving again.");
    expect((await suggest()).issue).toBeUndefined();
    expect(linear.calls).toEqual([{ name: "get_project", args: { query: unavailableProject } }]);
    await configure({ github: true, linearAccountId: account.id, linearProjectId: externalProject });

    const [first, second] = await Promise.all([suggest(), suggest()]);
    expect(first).toEqual(second);
    expect(first.highPriority).toBe(true);
    expect(first.issue).toMatchObject({ url: linearUrl, key: "LIN-42", description: "", accountId: account.id });
    expect((await suggest()).issue?.url).toBe(linearUrl);
    expect(githubReads).toEqual([{ owner: "itsoltech", name: "canopy", login: "account-101", limit: 10 }]);
    expect(linear.calls).toEqual([
      { name: "get_project", args: { query: unavailableProject } },
      { name: "get_project", args: { query: externalProject } },
      { name: "list_issues", args: { project: externalProject, assignee: "me", limit: 10, includeArchived: false } },
    ]);
    expect(unrelated.calls).toHaveLength(0);

    account = await grant(account, []);
    expect((await suggest()).issue).toMatchObject({ url: githubUrl, accountId: githubAccountId });
    expect(linear.calls).toHaveLength(3);
    const readsBeforeDisabling = githubReads.length;
    await configure({ github: false, linearAccountId: account.id, linearProjectId: externalProject });
    expect((await suggest()).issue).toBeUndefined();
    expect(githubReads).toHaveLength(readsBeforeDisabling);
    expect(await failure(configure({ linearAccountId: account.id, linearProjectId: crypto.randomUUID() }))).toContain(
      "Choose a connected Linear account",
    );
    await configure({});
    expect(linear.calls).toHaveLength(3);
  });

  test("omits a cached issue while a later turn in the same thread is working", async () => {
    await configure({ github: true });
    const match = (await suggest()).issue;
    expect(match?.url).toBe(githubUrl);
    const mention = issueMention(match!);
    const text = mentionPlaceholder(mention);
    const thread = (await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!;

    const first = await gw.api.sendMessage({
      threadId: thread.id,
      text,
      mentions: [create(MentionSchema, { ...mention, end: text.length })],
      clientRequestId: crypto.randomUUID(),
    });

    expect(await waitForTurn(thread.id, first.turn!.id, "completed")).toBe("completed");
    expect((await suggest()).issue?.url).toBe(githubUrl);

    async function whileRunning(text: string, mentions: Mention[], check: () => Promise<void>) {
      gw.worker.holdTurns = true;

      try {
        const sent = await gw.api.sendMessage({
          threadId: thread.id,
          text,
          mentions,
          clientRequestId: crypto.randomUUID(),
        });

        try {
          expect(await waitForTurn(thread.id, sent.turn!.id, "running")).toBe("running");
          await check();
        } finally {
          gw.worker.finish(thread.id, sent.turn!.id);
          expect(await waitForTurn(thread.id, sent.turn!.id, "completed")).toBe("completed");
        }
      } finally {
        gw.worker.holdTurns = false;
      }
    }

    await whileRunning("Continue with the next step.", [], async () => {
      expect((await suggest()).issue).toBeUndefined();
    });

    const changed = issueMention({
      ...match!,
      key: "itsoltech/canopy#30",
      url: "https://github.com/itsoltech/canopy/issues/30",
    });

    const changedText = mentionPlaceholder(changed);
    await whileRunning(changedText, [create(MentionSchema, { ...changed, end: changedText.length })], async () => {
      expect((await suggest()).issue?.url).toBe(githubUrl);
    });
  });

  test("a repository remap changes the GitHub assignee even with a warm cache", async () => {
    const repositoryName = "itsoltech/canopy";
    const before = await gw.api.getGitHubRepositoryAccount({ repositoryName });
    expect(before.accountId).toBe(githubAccountId);
    expect((await suggest()).issue?.accountId).toBe(githubAccountId);
    const other = await connectGitHub(gw, github, 102);
    const reads = githubReads.length;
    await gw.api.setGitHubRepositoryAccount({ repositoryName, accountId: other, expectedRevision: before.revision });

    expect((await suggest()).issue).toMatchObject({ accountId: other, accountLabel: "account-102" });
    expect(githubReads.slice(reads)).toEqual([{ owner: "itsoltech", name: "canopy", login: "account-102", limit: 10 }]);
  });

  test("rejects an MCP project error even when the result contains the selected UUID", async () => {
    account = await grant(account, [projectId]);
    projectResponse = (id) =>
      Response.json({
        jsonrpc: "2.0",
        id,
        result: { isError: true, structuredContent: { id: externalProject }, content: [] },
      });

    try {
      const error = await configure({
        github: true,
        linearAccountId: account.id,
        linearProjectId: externalProject,
      }).then(
        () => undefined,
        (cause) => ConnectError.from(cause),
      );

      expect(error?.code).toBe(Code.Unavailable);
      expect(error?.rawMessage).toContain("Try saving again");
    } finally {
      projectResponse = undefined;
    }
  });

  test.each(["null project", "explicit tool error"])("rejects an explicit Linear project miss (%s)", async (kind) => {
    const before = await projectSettings();
    projectResponse = (id) =>
      Response.json({
        jsonrpc: "2.0",
        id,
        result:
          kind === "null project"
            ? { structuredContent: { project: null }, content: [] }
            : { isError: true, content: [{ type: "text", text: `Project ${externalProject} not found.` }] },
      });

    try {
      const error = await configure({
        github: true,
        linearAccountId: account.id,
        linearProjectId: externalProject,
      }).then(
        () => undefined,
        (cause) => ConnectError.from(cause),
      );

      expect(error?.code).toBe(Code.InvalidArgument);
      expect(error?.rawMessage).toContain("Check the project UUID");
      expect(await projectSettings()).toEqual(before);
    } finally {
      projectResponse = undefined;
    }
  });

  test.each([
    { kind: "HTTP outage" },
    { kind: "tool rate limit", result: { isError: true, content: [{ type: "text", text: "Too many requests." }] } },
    { kind: "incomplete project", result: { structuredContent: { project: {} }, content: [] } },
    { kind: "empty tool content", result: { content: [] } },
    { kind: "truncated JSON in tool content", result: { content: [{ type: "text", text: '{"id":' }] } },
    {
      kind: "different project UUID",
      result: { content: [{ type: "text", text: JSON.stringify({ id: "ec56c309-ebc7-4b36-9762-d8d9a83ae586" }) }] },
    },
  ])("preserves settings and offers a retry for a Linear lookup failure ($kind)", async ({ result }) => {
    const before = await projectSettings();
    projectResponse = (id) =>
      result ? Response.json({ jsonrpc: "2.0", id, result }) : new Response(null, { status: 503 });

    try {
      const error = await configure({
        github: true,
        linearAccountId: account.id,
        linearProjectId: externalProject,
      }).then(
        () => undefined,
        (cause) => ConnectError.from(cause),
      );

      expect(error?.code).toBe(Code.Unavailable);
      expect(error?.rawMessage).toBe(
        result
          ? "Could not verify the project with Linear. Check the project UUID and account access. Try saving again."
          : "Could not verify the project with Linear. Try saving again.",
      );
      expect(await projectSettings()).toEqual(before);
    } finally {
      projectResponse = undefined;
    }
  });

  test("cancellation settles verification while the Linear grant read is still pending", async () => {
    const checkingGrant = Promise.withResolvers<void>();
    const grantResult = Promise.withResolvers<boolean>();
    const request = new AbortController();
    const openSession = spyOn(mcp, "withMcp");
    const callTool = spyOn(Client.prototype, "callTool");
    let grantReads = 0;

    const verification = verifyLinearSuggestionProject(
      {
        server: {
          id: account.id,
          name: account.name,
          url: linear.url,
          transport: "http",
          enabled: true,
          headers: { Authorization: `Bearer ${linear.secret}` },
        },
        projectId: externalProject,
        granted: () => {
          if (++grantReads === 1) return Promise.resolve(true);
          checkingGrant.resolve();

          return grantResult.promise;
        },
        audit: () => Promise.resolve(),
      },
      request.signal,
    ).then(
      () => true,
      () => false,
    );

    try {
      await Promise.race([
        checkingGrant.promise,
        verification.then(() => {
          throw new Error("Verification ended before reading the grant");
        }),
      ]);
      request.abort();
      const outcome = await Promise.race([verification, Bun.sleep(1_000).then(() => "pending")]);
      expect(outcome).toBe(false);
      expect(callTool).not.toHaveBeenCalled();

      grantResult.resolve(true);
      const session = openSession.mock.results[0];

      if (session?.type !== "return") throw new Error("Linear verification did not open an MCP session");
      await expect(session.value).rejects.toMatchObject({ kind: "timeout", phase: "tools/call" });
      expect(callTool).not.toHaveBeenCalled();
    } finally {
      grantResult.resolve(true);
      await verification;
      callTool.mockRestore();
      openSession.mockRestore();
    }
  });

  test("cancels an in-flight Linear read without saving the selection", async () => {
    const suggestions = gw.core.connectors.threadSuggestions;
    const verify = suggestions.verify.bind(suggestions);
    const completed = Promise.withResolvers<Code | undefined>();
    const reachedLinear = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const request = new AbortController();
    projectResponse = async (id) => {
      reachedLinear.resolve();
      await release.promise;

      return Response.json({ jsonrpc: "2.0", id, result: { structuredContent: { id: externalProject }, content: [] } });
    };

    const spy = spyOn(suggestions, "verify").mockImplementation((...args) =>
      verify(...args).then(
        (value) => {
          completed.resolve(undefined);

          return value;
        },
        (cause) => {
          completed.resolve(ConnectError.from(cause).code);
          throw cause;
        },
      ),
    );

    const saved = configure({ linearAccountId: account.id, linearProjectId: externalProject }, request.signal).then(
      () => undefined,
      (cause) => ConnectError.from(cause),
    );

    try {
      await Promise.race([
        reachedLinear.promise,
        saved.then(() => {
          throw new Error("Save ended before reaching Linear");
        }),
      ]);
      request.abort();
      expect(await completed.promise).toBe(Code.Canceled);
      expect((await saved)?.code).toBe(Code.Canceled);
      expect(
        (await gw.api.getSettings({})).projects.find((p) => p.projectId === projectId)?.threadSuggestions
          ?.linearAccountId,
      ).toBe("");
    } finally {
      release.resolve();
      await saved;
      spy.mockRestore();
      projectResponse = undefined;
    }
  });

  test.each(["account", "settings"])("rejects a changed %s revision after verifying Linear", async (changed) => {
    const suggestions = gw.core.connectors.threadSuggestions;
    const verify = suggestions.verify.bind(suggestions);
    const verified = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();

    const spy = spyOn(suggestions, "verify").mockImplementation(async (...args) => {
      const revision = await verify(...args);
      verified.resolve();
      await release.promise;

      return revision;
    });

    const saved = configure({ github: true, linearAccountId: account.id, linearProjectId: externalProject }).then(
      () => undefined,
      (cause) => ConnectError.from(cause),
    );

    try {
      await Promise.race([
        verified.promise,
        saved.then(() => {
          throw new Error("Save ended before verification");
        }),
      ]);

      if (changed === "account") account = await grant(account, [projectId]);
      else await configure({ github: false });
      release.resolve();
      const error = await saved;
      expect(error?.code).toBe(changed === "account" ? Code.InvalidArgument : Code.FailedPrecondition);
      expect(error?.rawMessage).toContain(changed === "account" ? "Linear account changed" : "settings changed");
    } finally {
      release.resolve();
      await saved;
      spy.mockRestore();
    }
  });
});
