import { beforeAll, describe, expect, test } from "bun:test";
import { create, toJsonString, type MessageInitShape } from "@bufbuild/protobuf";
import { AgentTool, AgentToolResultSchema, bots, StartTurnSchema, type ThreadSecretDelivery } from "@canopy/contracts";
import { PROJECT_SECRET_LEASES, type JsonObject } from "@canopy/domain";
import { PROJECT_LOGINS } from "@canopy/domain/project-logins";
import { AGENT_BROWSER_HANDOFF_CAPABILITY, BROWSER_ONLY_CAPABILITY } from "@canopy/domain/release/protocol";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { parseLoginValue } from "../../apps/worker/src/runtime/project-login-values.ts";
import { botsSuite, reply, tool } from "./support/bots.ts";
import { eventually, type ScriptedWorker } from "./support/gateway.ts";

const origin = "https://hotel.example";
const deniedLogin = { error: "Check the bot's vault login, worker and browser session." };
const deniedLease = { isError: true, content: "Vault login is unavailable for this browser, site or turn." };
const decode = Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject));
const readId = Schema.decodeUnknownSync(Schema.String.check(Schema.isUUID()));

const hello = {
  capabilities: [
    "agent_tools_v1",
    AGENT_BROWSER_HANDOFF_CAPABILITY,
    BROWSER_ONLY_CAPABILITY,
    PROJECT_SECRET_LEASES,
    PROJECT_LOGINS,
    "running_turns",
  ],
};

type Scope = { threadId: string; turnId: string };

describe("personal vault sign-in through a delegated browser", () => {
  const address = crypto.randomUUID();
  const omitted = crypto.randomUUID();
  const credentials = new Map<string, { username: string; password: string; site: string }>();

  const exposed = (text: string) =>
    text.includes(address) ||
    text.includes(omitted) ||
    [...credentials.values()].some(({ username, password }) => text.includes(username) || text.includes(password));

  const deliveries: (Scope & { requestId: string; memoryOnly: boolean; login: boolean; grant: string | undefined })[] =
    [];

  // Never retain the envelope or let a failed matcher print the credentials.
  function receive({ requestId, threadId, turnId, revision, remove, memoryOnly, login, value }: ThreadSecretDelivery) {
    if (!remove) {
      const parsed = parseLoginValue(value);

      const grant = [...credentials].find(
        ([key, entry]) =>
          parsed?.name === key &&
          parsed.hide_username &&
          !parsed.one_time_code_setup &&
          parsed.websites.length === 1 &&
          parsed.websites[0] === entry.site &&
          parsed.username === entry.username &&
          parsed.password === entry.password,
      )?.[0];

      const profile = login ? undefined : decode(value);

      const scoped =
        profile?.["origin"] === origin &&
        profile["operation"] === "shipping" &&
        JSON.stringify(profile["values"]) === JSON.stringify({ address });

      deliveries.push({
        requestId,
        threadId,
        turnId,
        memoryOnly,
        login,
        grant: scoped && profile ? readId(profile["name"]) : grant,
      });
    }

    return { requestId, threadId, turnId, revision, applied: true, file: "" };
  }

  const { suite, add, send, settled } = botsSuite({
    database: "sqlite",
    worker: { hello, onSecretDelivery: receive },
  });

  async function enable(worker: ScriptedWorker, workerId: string) {
    worker.holdTurns = true;
    worker.link.send({
      case: "agentToolsReport",
      value: { tools: [{ tool: AgentTool.BROWSER, installed: true, ready: true, version: "0.43.0" }] },
    });

    const ready = await eventually(
      async () =>
        (await suite.gw.api.getOverview({})).workers.some(
          (w) => w.id === workerId && w.appliedVersion > 0n && w.agentTools.some((t) => t.tool?.ready),
        ),
      Boolean,
    );

    expect(ready).toBe(true);
    await suite.gw.api.setAgentToolEnabled({ workerId, tool: AgentTool.BROWSER, enabled: true });
  }

  beforeAll(() => enable(suite.currentWorker, suite.gw.workerId));

  const createBot = (name: string) =>
    add(name, { workerId: suite.gw.workerId, approvalPolicy: "full_access", threadPermission: "full_auto" });

  async function finished(botId: string) {
    const chat = await settled(botId);
    expect(exposed(toJsonString(bots.BotConversationSchema, chat))).toBe(false);
    expect(chat.working).toBe(false);
    expect(chat.approvals.length).toBe(0);
  }

  async function invoke(botId: string, name: string, args: JsonObject = {}, background = false) {
    const input = crypto.randomUUID();
    let result = "";
    let leaked = false;
    let owner = false;
    suite.model = async (request) => {
      leaked ||= exposed(
        JSON.stringify([request.instructions, request.messages, request.memoryContext, request.tools]),
      );

      if (request.turn?.input !== input) return reply("Received");
      owner = !!request.ownerAccess;
      const last = request.messages.at(-1)!;

      if (last.role !== "tool") return tool(name, args);
      result = last.text;

      return reply("Checked");
    };

    if (background)
      await suite.current.bots.run((s) =>
        s.enqueue(suite.gw.userId, botId, input, crypto.randomUUID(), { sender: "system", event: true, hops: 1 }),
      );
    else await send(botId, input);
    await finished(botId);
    expect(leaked).toBe(false);
    expect(owner).toBe(!background);
    expect(result.length).toBeGreaterThan(0);

    return decode(result);
  }

  async function update(change: MessageInitShape<typeof bots.UpdatePersonalVaultRequestSchema>) {
    const vault = await suite.gw.api.updatePersonalVault(change).catch(() => {
      throw new Error("Vault update failed for " + change.action);
    });

    expect(exposed(toJsonString(bots.PersonalVaultSchema, vault))).toBe(false);

    return vault;
  }

  async function requestLogin(botId: string, site: string) {
    const card = await invoke(botId, "request_vault_access", {
      origin: site,
      fields: ["username", "password"],
      purpose: "Check my reservation",
      operation: "login",
    });

    expect(card["status"]).toBe("awaiting_owner");

    return readId(card["id"]);
  }

  async function decide(botId: string, requestId: string, action: "save_grant" | "save_login_grant", site: string) {
    const values = { username: crypto.randomUUID(), password: crypto.randomUUID() };
    credentials.set(requestId, { ...values, site });

    const state = await update({
      botId,
      requestId,
      action,
      kind: "login",
      name: "Booking " + requestId,
      origin: site,
      values,
    });

    expect(state.request?.status).toBe("granted");
    expect(state.grants.find((g) => g.id === requestId)?.browserWorkerId).toBe(
      action === "save_login_grant" ? suite.gw.workerId : "",
    );
    await finished(botId);
  }

  async function grant(botId: string, action: "save_grant" | "save_login_grant", site = origin) {
    const requestId = await requestLogin(botId, site);
    await decide(botId, requestId, action, site);

    return requestId;
  }

  function delegation(grantId: string) {
    return {
      project_id: suite.projectId,
      workspace_id: suite.workspaceId,
      worker_id: suite.gw.workerId,
      required_agent_tool: "browser",
      vault_grant_id: grantId,
      provider: "codex",
      provider_instance: "bots-test",
      model: "gpt-6.1-sol",
      prompt: "Check my reservation",
    };
  }

  async function running(receipt: JsonObject) {
    expect(receipt).toMatchObject({ worker_id: suite.gw.workerId });
    const scope = { threadId: readId(receipt["thread_id"]), turnId: readId(receipt["turn_id"]) };

    await expectTurn(scope.turnId, "running");
    const command = suite.currentWorker.commands.find((c) => c.case === "startTurn" && c.value.turnId === scope.turnId);

    if (command?.case !== "startTurn") throw new Error("No browser turn reached the worker");
    expect(exposed(toJsonString(StartTurnSchema, command.value))).toBe(false);
    expect(command.value.thread?.threadId).toBe(scope.threadId);
    expect(command.value.thread?.browserOnly).toBe(true);

    return scope;
  }

  async function finish({ threadId, turnId }: Scope) {
    suite.currentWorker.finish(threadId, turnId);
    await expectTurn(turnId, "completed");
  }

  async function expectTurn(turnId: string, status: string) {
    const turns = await eventually(
      () =>
        suite.gw.runtime.runPromise(
          SqlClient.SqlClient.use((sql) => sql<{ status: string }>`SELECT status FROM turns WHERE id=${turnId}`),
        ),
      (rows) => rows[0]?.status === status,
    );

    expect(turns[0]?.status).toBe(status);
  }

  async function automation(scope: Scope, name: string, args: JsonObject = {}) {
    const callId = crypto.randomUUID();

    const result = await suite.currentWorker.callTool({
      ...scope,
      callId,
      tool: "authorize_local_automation",
      args: {
        tool: AgentTool.BROWSER,
        name,
        arguments: JSON.stringify({ session: scope.threadId, ...args }),
      },
      expiresAt: new Date(Date.now() + 60_000),
    });

    expect(exposed(toJsonString(AgentToolResultSchema, result))).toBe(false);

    return result;
  }

  const authorize = (scope: Scope, login: string, session = scope.threadId) =>
    automation(scope, "agent_browser_vault_sign_in", { login, session });

  async function admission(scope: Scope, grantId: string) {
    const result = await authorize(scope, grantId);
    expect(result).toMatchObject({ isError: false, content: "allowed" });

    return result.callId;
  }

  async function lease(scope: Scope, name: string, authorization: string, site = origin, worker = suite.currentWorker) {
    const result = await worker.callTool({
      ...scope,
      tool: "lease_vault_login",
      expiresAt: new Date(Date.now() + 60_000),
      args: { name, authorization, origin: site },
    });

    expect(exposed(toJsonString(AgentToolResultSchema, result))).toBe(false);

    return result;
  }

  test("a legacy login permission exposes metadata without granting browser sign-in", async () => {
    const { id: botId } = await createBot("Legacy");
    const grantId = await grant(botId, "save_grant");

    expect(await invoke(botId, "list_vault_grants")).toEqual({
      grants: [{ id: grantId, origin, operation: "login", fields: ["password", "username"] }],
    });
    expect(await invoke(botId, "start_thread", delegation(grantId))).toEqual(deniedLogin);
  }, 15_000);

  test("a separate owner cannot discover or revoke the grant using its ID", async () => {
    const { id: botId } = await createBot("Private login");
    const grantId = await grant(botId, "save_login_grant");
    const otherOwner = crypto.randomUUID();
    const otherBot = crypto.randomUUID();

    await suite.gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO users(id,email,display_name,role) VALUES(${otherOwner},'other@example.test','Other','user')`;
          yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
        SELECT ${otherBot},${otherOwner},'foreign',configuration,provider,provider_instance FROM bots WHERE id=${botId}`;
        }),
      ),
    );

    const vault = await suite.current.bots.run((s) =>
      s.getPersonalVault(otherOwner, { botId: otherBot, requestId: "" }),
    );

    expect(vault.activity).toEqual([]);
    const own = await suite.gw.api.getPersonalVault({ botId });
    const cursor = own.activity[0]?.id;

    if (!cursor) throw new Error("Missing grant activity");

    const refused = await suite.current.bots.run((s) =>
      s
        .getPersonalVault(otherOwner, { botId: otherBot, requestId: "", activityCursor: cursor })
        .pipe(Effect.match({ onFailure: (e) => e.message, onSuccess: () => "" })),
    );

    expect(refused).toBe("Refresh your vault history.");
    expect(vault.entries.length).toBe(0);
    expect(vault.grants.length).toBe(0);
    const revoke = create(bots.UpdatePersonalVaultRequestSchema, { botId: otherBot, action: "revoke", grantId });

    const refusal = await suite.current.bots.run((s) =>
      s
        .updatePersonalVault(otherOwner, revoke)
        .pipe(Effect.match({ onFailure: (e) => e.message, onSuccess: () => "" })),
    );

    expect(refusal).toBe("Vault access not found.");
    expect(await invoke(botId, "list_vault_grants")).toMatchObject({ grants: [{ id: grantId, browser_login: true }] });
  }, 15_000);

  test("the decision turn can start one browser using only the newly approved login", async () => {
    const { id: botId } = await createBot("Continue booking");
    const prior = await grant(botId, "save_login_grant", "https://other.example");
    const fresh = await requestLogin(botId, origin);
    const denied: string[] = [];
    let result = "";
    let leaked = false;
    let names: string[] = [];
    suite.model = async (input) => {
      const turn = input.turn;

      if (turn?.client_request_id !== "vault:" + fresh) return reply("Received");
      leaked ||= exposed(JSON.stringify([input.instructions, input.messages, input.tools]));
      names = input.tools.map((spec) => spec.name);
      const start = input.tools.find((spec) => spec.name === "start_thread");

      if (!start) return reply("Unavailable");
      const last = input.messages.at(-1)!;
      const first = last.role !== "tool";

      // Exercise planning even when the scope violation would terminate the model's turn.
      denied.push(
        await suite.current.bots.run((s) =>
          s
            .planCall(turn, crypto.randomUUID(), start, delegation(first ? prior : fresh))
            .pipe(Effect.match({ onFailure: (e) => e.message, onSuccess: () => "" })),
        ),
      );

      if (first) return tool("start_thread", delegation(fresh));
      result = last.text;

      return reply("Delegated");
    };

    await decide(botId, fresh, "save_login_grant", origin);
    expect(leaked).toBe(false);
    expect(names).toContain("start_thread");
    expect(names).not.toContain("send_message");
    expect(denied).toEqual([
      "This action is outside the current vault decision.",
      "This action is outside the current vault decision.",
    ]);
    const active = await running(decode(result));
    expect((await authorize(active, prior)).isError).toBe(true);
    await admission(active, fresh);
    await finish(active);
  }, 20_000);

  test("the login is bound to the selected worker, private bot and an isolated browser thread", async () => {
    const { id: botId } = await createBot("Selected worker");
    const { id: other } = await createBot("Other bot");
    const grantId = await grant(botId, "save_login_grant");
    const { gw } = suite;
    const { workerId, credential } = await gw.addWorker("Another computer");
    const worker = await gw.connect(workerId, credential, "linux", { hello, onSecretDelivery: receive });
    await enable(worker, workerId);

    const workspace = (await gw.api.createWorkspace({ projectId: suite.projectId, workerId, rootPath: "/app" }))
      .workspace!;

    // A card already visible on another client cannot authorize a different worker after a move.
    const pending = await requestLogin(other, origin);
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE bots SET configuration=json_set(configuration,'$.workerId',${workerId}) WHERE id=${other}`,
      ),
    );
    const stale = await gw.api.getPersonalVault({ botId: other, requestId: pending });
    expect(stale.request?.status).toBe("expired");

    const refused = await gw.api
      .updatePersonalVault({ botId: other, requestId: pending, entryId: stale.entries[0]!.id, action: "grant_login" })
      .then(
        () => false,
        () => true,
      );

    expect(refused).toBe(true);
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql`UPDATE bots SET configuration=json_set(configuration,'$.workerId',${gw.workerId}) WHERE id=${other}`,
      ),
    );

    const start = delegation(grantId);
    const { worker_id: _worker, required_agent_tool: _tool, ...ordinary } = start;

    expect(await invoke(other, "list_vault_grants")).toEqual({ grants: [] });
    expect(await invoke(other, "start_thread", start)).toEqual(deniedLogin);
    expect(await invoke(botId, "start_thread", start, true)).toEqual({
      error: "Selecting an automation tool requires owner permissions for this run.",
    });
    expect(await invoke(botId, "start_thread", ordinary)).toEqual({ error: "Choose a browser login from the vault." });
    expect(await invoke(botId, "start_thread", { ...start, worker_id: workerId, workspace_id: workspace.id })).toEqual(
      deniedLogin,
    );

    const active = await running(await invoke(botId, "start_thread", start));
    const chat = await gw.core.bots.run((s) => s.conversation(gw.userId, botId));
    expect(chat.previewTurns).toEqual([]);
    const before = deliveries.length;
    const authorization = await admission(active, grantId);
    expect(await lease(active, grantId, authorization, origin, worker)).toMatchObject(deniedLease);
    expect(deliveries.length).toBe(before);
    const message = { thread_id: active.threadId, text: "Check the room type" };
    expect(await invoke(other, "send_message", message)).toEqual(deniedLogin);
    expect(await invoke(botId, "send_message", message, true)).toEqual({
      error: "Vault login requires a private owner request.",
    });
    await finish(active);
  }, 30_000);

  test("only the approved profile subset reaches a browser and the owner can trace its release after deletion", async () => {
    const { id: botId } = await createBot("Delivery");

    const state = await update({
      botId,
      action: "save",
      origin,
      name: "Delivery",
      kind: "shipping",
      values: { address, phone: omitted },
    });

    const entryId = readId(state.entries.find((e) => e.name === "Delivery")?.id);

    const card = await invoke(botId, "request_vault_access", {
      operation: "shipping",
      origin,
      fields: ["address"],
      purpose: "Deliver the package",
    });

    const profile = readId(card["id"]);
    await update({ botId, action: "grant_profile", entryId, requestId: profile });
    await finished(botId);
    expect(await invoke(botId, "list_vault_grants")).toMatchObject({
      grants: [{ id: profile, browser_profile: true, fields: ["address"] }],
    });
    const active = await running(await invoke(botId, "start_thread", delegation(profile)));
    expect((await authorize(active, profile)).isError).toBe(true);
    const fill = () => automation(active, "agent_browser_vault_fill", { profile });
    const admitted = await fill();
    expect(admitted.isError).toBe(false);
    expect(await lease(active, profile, admitted.callId, "https://other.example")).toMatchObject(deniedLease);
    const before = deliveries.length;
    expect((await lease(active, profile, (await fill()).callId)).isError).toBe(false);
    expect(deliveries.slice(before)).toMatchObject([{ memoryOnly: true, login: false, grant: profile }]);
    const unused = await fill();
    const removed = await update({ botId, action: "delete", entryId });
    expect(await lease(active, profile, unused.callId)).toMatchObject(deniedLease);
    expect(removed.activity.find((item) => item.botId === botId && item.action === "browser_fill")).toMatchObject({
      operation: "shipping",
      origin,
      taskId: active.turnId,
      fields: ["address"],
      purpose: "Deliver the package",
      result: "released",
    });
    expect(removed.activity.find((item) => item.action === "delete" && item.botId === botId)?.fields).toEqual([
      "address",
      "phone",
    ]);
    await finish(active);
  }, 30000);

  test("recovery is bound to the exact original login URL and the current delegation", async () => {
    const { id: botId } = await createBot("Travel");
    const login = await grant(botId, "save_login_grant");
    const active = await running(await invoke(botId, "start_thread", delegation(login)));
    const url = origin + "/login";
    expect((await automation(active, "agent_browser_open", { url })).isError).toBe(false);
    expect((await lease(active, login, await admission(active, login))).isError).toBe(false);
    await finish(active);

    const reused = await running(
      await invoke(botId, "send_message", { thread_id: active.threadId, text: "Check the reservation status" }),
    );

    const restore = (page: string) => automation(reused, "agent_browser_vault_restore", { login, url: page });
    expect((await restore(origin + "/unexpected")).isError).toBe(true);
    const admitted = await restore(url);
    expect(admitted.isError).toBe(false);
    expect((await lease(reused, login, admitted.callId)).isError).toBe(false);
    expect(await lease(reused, login, admitted.callId)).toMatchObject(deniedLease);
    await finish(reused);
  }, 30000);

  test("a live login can be reused on the same thread, and revocation also blocks an admitted lease", async () => {
    const { id: botId } = await createBot("Reservations");
    const grantId = await grant(botId, "save_login_grant");
    const start = delegation(grantId);
    const active = await running(await invoke(botId, "start_thread", start));
    const { threadId } = active;
    const wrong = crypto.randomUUID();
    const before = deliveries.length;
    expect((await authorize(active, grantId, wrong)).isError).toBe(true);
    expect(await lease(active, grantId, wrong)).toMatchObject(deniedLease);
    expect(await lease(active, wrong, await admission(active, grantId))).toMatchObject(deniedLease);
    expect(await lease(active, grantId, await admission(active, grantId), origin + ":8443")).toMatchObject(deniedLease);
    expect(deliveries.length).toBe(before);

    const authorization = await admission(active, grantId);
    const saved = await lease(active, grantId, authorization);
    expect(saved.isError).toBe(false);
    const receipt = decode(saved.resultJson || saved.content);
    expect(receipt["status"]).toBe("saved");
    expect(deliveries.slice(before)).toEqual([
      { ...active, requestId: readId(receipt["request_id"]), memoryOnly: true, login: true, grant: grantId },
    ]);
    expect(await lease(active, grantId, authorization)).toMatchObject(deniedLease);
    expect(deliveries.length).toBe(before + 1);
    const unused = await admission(active, grantId);
    await finish(active);
    expect(await invoke(botId, "list_vault_grants")).toMatchObject({
      grants: [{ id: grantId, browser_login: true, worker_id: suite.gw.workerId, browser_thread_id: threadId }],
    });
    const message = { thread_id: threadId, text: "Check the arrival time" };
    const reused = await running(await invoke(botId, "send_message", message));
    expect(reused.threadId).toBe(threadId);
    expect(reused.turnId).not.toBe(active.turnId);
    expect(await lease(reused, grantId, unused)).toMatchObject(deniedLease);
    expect((await automation(reused, "agent_browser_snapshot")).isError).toBe(false);
    const pending = await admission(reused, grantId);
    await update({ botId, action: "revoke", grantId });
    expect(await lease(reused, grantId, pending)).toMatchObject(deniedLease);
    expect((await automation(reused, "agent_browser_snapshot")).isError).toBe(true);
    expect(deliveries.length).toBe(before + 1);
    expect(await invoke(botId, "list_vault_grants")).toEqual({ grants: [] });
    expect(await invoke(botId, "start_thread", start)).toEqual(deniedLogin);
    expect(await invoke(botId, "send_message", message)).toEqual(deniedLogin);
    await finish(reused);
  }, 30_000);
  test("a login session can use a separate profile only for a delegation explicitly naming it", async () => {
    const { id: botId } = await createBot("Hotel address");
    const login = await grant(botId, "save_login_grant");

    const request = await invoke(botId, "request_vault_access", {
      operation: "shipping",
      origin,
      fields: ["address"],
      purpose: "Send my documents",
    });

    const profile = readId(request["id"]);
    await update({
      action: "save_profile_grant",
      requestId: profile,
      kind: "shipping",
      name: "Hotel correspondence",
      values: { address },
      botId,
      origin,
    });
    await finished(botId);
    const first = await running(await invoke(botId, "start_thread", delegation(login)));
    const fill = (scope: Scope) => automation(scope, "agent_browser_vault_fill", { profile });
    expect((await fill(first)).isError).toBe(true);
    await finish(first);
    const message = { thread_id: first.threadId, text: "Enter my address for review" };
    const active = await running(await invoke(botId, "send_message", { ...message, vault_profile_id: profile }));
    const permit = await fill(active);
    expect(permit.isError).toBe(false);
    expect(await lease(active, login, permit.callId)).toMatchObject(deniedLease);
    expect((await lease(active, profile, permit.callId)).isError).toBe(false);
    expect(deliveries.at(-1)).toMatchObject({ ...active, grant: profile, login: false, memoryOnly: true });
    await finish(active);
    const later = await running(await invoke(botId, "send_message", message));
    expect((await fill(later)).isError).toBe(true);
    await finish(later);
  }, 30000);

  test("history pages preserve equal timestamps without repeating items when a newer event arrives", async () => {
    const { id: botId } = await createBot("Audit");

    const ids = Array.from({ length: 42 }, () => crypto.randomUUID())
      .sort()
      .reverse();

    await suite.gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            for (const id of ids)
              yield* sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,details,created_at)
        VALUES(${id},${suite.gw.userId},'vault_save','personal_vault',${JSON.stringify({ botId })},'2099-01-01T01:00:00.000000Z')`;
          }),
        ),
      ),
    );
    const first = await suite.gw.api.getPersonalVault({ botId });
    expect(first.activity.map((item) => item.id)).toEqual(ids.slice(0, 40));
    await suite.gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,details,created_at)
      VALUES(${crypto.randomUUID()},${suite.gw.userId},'vault_save','personal_vault',${JSON.stringify({ botId })},'2099-01-01T01:00:01.000000Z')`,
      ),
    );
    const page = await suite.gw.api.getPersonalVault({ botId, activityCursor: first.nextActivityCursor });
    expect(page.activity.filter((item) => item.botId === botId).map((item) => item.id)).toEqual(ids.slice(40));
  }, 15000);
});
