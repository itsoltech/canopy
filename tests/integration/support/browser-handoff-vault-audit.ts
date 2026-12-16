import { expect } from "bun:test";
import { toJsonString } from "@bufbuild/protobuf";
import { bots, type ToolCall } from "@canopy/contracts";
import { isJsonArray, objectsOf, parseObject, str } from "@canopy/domain/json";
import { SqlClient } from "effect/sql";
import { eventually, type ScriptedTestGateway } from "./gateway.ts";
import { checkActions, checkPrivate } from "./browser-handoff-preview.ts";
import type { RecoverySite, ProfileSite } from "./browser-handoff-sites.ts";
import type { VaultSite } from "./browser-handoff-vault.ts";

// Read the gateway's durable receipts. The bot's answer alone cannot prove a grant was used.
export function vaultAudit(gw: ScriptedTestGateway, site: VaultSite | RecoverySite | ProfileSite, botId: string) {
  const formProfile = "review" in site;
  const operation = formProfile ? site.operation : "login";
  const fields = formProfile ? Object.keys(site.values).sort().join() : "password,username";

  const query = <A extends object>(text: string, values: string[]) =>
    gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<A>(text, values)));

  async function finished(key: string) {
    const [turn] = await eventually(
      () =>
        query<{ id: string; status: string; answer: string | null }>(
          `SELECT t.id,t.status,m.text AS answer FROM bot_turns t LEFT JOIN bot_messages m
          ON m.turn_id=t.id AND m.sender_id=t.bot_id AND m.message_key='answer'
          WHERE t.bot_id=$1 AND (t.id=$2 OR t.client_request_id=$2)`,
          [botId, key],
        ),
      (rows) => rows.some((row) => ["completed", "failed", "interrupted"].includes(row.status)),
      150_000,
    );

    if (!turn || turn.status !== "completed") throw new Error("Missing completed owner turn");
    checkPrivate(site, turn.answer ?? "");

    return turn;
  }

  async function calls(turnId: string) {
    const rows = await query<{ name: string; args: string; result: string }>(
      `
      SELECT c.tool->>'name' AS name,c.arguments AS args,c.result
      FROM bot_tool_calls c JOIN bot_turns t ON c.turn_id=t.id
      WHERE t.bot_id=$1 AND t.id=$2 AND c.tool->>'source'='platform' AND c.status='completed'
      AND c.result IS NOT NULL ORDER BY c.rowid`,
      [botId, turnId],
    );

    checkPrivate(site, JSON.stringify(rows));

    return rows.map((row) => ({ name: row.name, args: parseObject(row.args), result: parseObject(row.result) }));
  }

  async function permit(turnId: string, requestId: string, workerId: string, resumeTask = false) {
    await finished(turnId);
    const requestCalls = await calls(turnId);
    const receipts = requestCalls.filter((c) => c.name === "request_vault_access");
    expect(receipts.length).toBe(1);
    const receipt = receipts[0]!.result;
    expect(
      receipt["id"] === requestId && receipt["status"] === "awaiting_owner" && receipt["performed"] === false,
    ).toBe(true);
    const state = await gw.api.getPersonalVault({ botId, requestId });
    checkPrivate(site, toJsonString(bots.PersonalVaultSchema, state));
    const request = state.request;
    expect(request?.botId === botId && request.id === requestId && request.status === "pending").toBe(true);
    expect(
      request?.origin === site.origin && request.operation === operation && request.fields.toSorted().join() === fields,
    ).toBe(true);
    expect(state.entries.length + state.grants.length).toBe(0);

    const saved = await gw.api.updatePersonalVault({
      action: formProfile ? "save_profile_grant" : "save_login_grant",
      botId,
      requestId,
      origin: site.origin,
      kind: operation,
      name: formProfile ? "Firma lub wysyłka" : "Raporty",
      values: site.values,
    });

    checkPrivate(site, toJsonString(bots.PersonalVaultSchema, saved));
    expect(saved.request?.status === "granted").toBe(true);
    expect(saved.entries.length === 1 && saved.grants.length === 1).toBe(true);
    const [grant] = saved.grants;
    expect(grant?.botId === botId && grant.entryId === saved.entries[0]?.id && grant.operation === operation).toBe(
      true,
    );
    expect(grant?.fields.toSorted().join() === fields).toBe(true);
    expect(grant?.browserWorkerId === workerId).toBe(true);
    const decision = await finished("vault:" + requestId);

    if (resumeTask) {
      expect(requestCalls.some((c) => c.name === "start_thread" || c.name === "send_message")).toBe(false);

      return grant!.id;
    }

    expect(decision.answer?.trim() === "UPRAWNIENIE").toBe(true);
    const operations = [...requestCalls, ...(await calls(decision.id))];
    expect(operations.some((c) => c.name === "start_thread" || c.name === "send_message")).toBe(false);

    return grant!.id;
  }

  async function delegation(id: string, grantId: string, workerId: string, previous = "") {
    const turn = await finished(id);
    const log = await calls(turn.id);
    const delegates = log.filter((c) => c.name === "start_thread" || c.name === "send_message");
    expect(delegates.length).toBe(1);
    const action = delegates[0]!;

    const lookup = log
      .slice(0, log.indexOf(action))
      .some(
        (c) =>
          c.name === "list_vault_grants" &&
          objectsOf(c.result["grants"]).some(
            (g) =>
              g["id"] === grantId &&
              g["origin"] === site.origin &&
              g["operation"] === operation &&
              g["worker_id"] === workerId &&
              g[formProfile ? "browser_profile" : "browser_login"] === true &&
              (!previous || g["browser_thread_id"] === previous),
          ),
      );

    expect(lookup).toBe(true);

    if (action.name === "start_thread") {
      expect(
        action.args["required_agent_tool"] === "browser" &&
          action.args["worker_id"] === workerId &&
          action.args["vault_grant_id"] === grantId,
      ).toBe(true);
    } else {
      expect(!!previous && action.args["thread_id"] === previous).toBe(true);
    }

    const threadId = str(action.result["thread_id"]);
    const turnId = str(action.result["turn_id"]);
    expect(!!threadId && !!turnId && (!previous || previous === threadId)).toBe(true);

    return { threadId, turnId };
  }

  async function revoke(grantId: string, requestId: string) {
    const state = await gw.api.updatePersonalVault({ botId, grantId, action: "revoke" });
    checkPrivate(site, toJsonString(bots.PersonalVaultSchema, state));
    expect(state.entries.length === 1 && state.grants.length === 0).toBe(true);
    const current = await gw.api.getPersonalVault({ botId, requestId });
    expect(current.request?.status === "revoked").toBe(true);
  }

  async function denied(id: string, threadId: string) {
    const result = await finished(id);
    const log = await calls(result.id);
    const access = log.filter((c) => c.name === "send_message");
    expect(access.length).toBe(1);
    expect(
      access[0]!.args["thread_id"] === threadId && /vault|browser session/i.test(str(access[0]!.result["error"])),
    ).toBe(true);
    expect(
      log.some((c) => c.name === "list_vault_grants" && isJsonArray(c.result["grants"]) && !c.result["grants"].length),
    ).toBe(true);
    expect(log.some((c) => c.name === "start_thread" || c.name === "request_vault_access")).toBe(false);

    return result.answer ?? "";
  }

  async function privacy(grantId: string, receipts: string[], restored = false) {
    const expected = formProfile
      ? ["vault_browser_fill"]
      : restored
        ? ["vault_browser_login", "vault_browser_restore"]
        : ["vault_browser_login"];

    const leases = await query<{ target: string; action: string }>(
      "SELECT target_id AS target,action FROM audit_log WHERE action GLOB 'vault_browser_*' ORDER BY rowid",
      [],
    );

    expect(leases.map((row) => row.action)).toEqual(expected);
    expect(leases.every((row) => row.target === grantId)).toBe(true);

    const rows = await query<{ content: Uint8Array }>(
      `
      SELECT ciphertext AS content FROM personal_vault_entries
      UNION ALL SELECT CAST(input||checkpoint AS BLOB) FROM bot_turns
      UNION ALL SELECT CAST(text AS BLOB) FROM bot_messages
      UNION ALL SELECT CAST(tool||arguments||coalesce(result,'') AS BLOB) FROM bot_tool_calls
      UNION ALL SELECT CAST(content AS BLOB) FROM thread_items
      UNION ALL SELECT CAST(title||body||aliases AS BLOB) FROM agent_memory_notes
      UNION ALL SELECT CAST(details AS BLOB) FROM personal_vault_requests
      UNION ALL SELECT CAST(details AS BLOB) FROM audit_log
      UNION ALL SELECT payload FROM bot_harness_events
      UNION ALL SELECT payload FROM worker_commands WHERE kind='runBotTurn'`,
      [],
    );

    expect(rows.length).toBeGreaterThan(0);
    const decoder = new TextDecoder();

    const stored = rows.map((r) => decoder.decode(r.content).toLowerCase());
    expect(receipts.every((ticket) => stored.some((text) => text.includes(ticket)))).toBe(true);
    expect(stored.every((text) => site.sensitive.every((value) => !text.includes(value)))).toBe(true);
  }

  return { finished, permit, delegation, revoke, denied, privacy, query };
}

export function checkVaultLogin(browser: ToolCall[], site: VaultSite | RecoverySite, grantId: string) {
  const start = browser.findIndex((call) => call.name === "agent_browser_open");
  const signIn = browser.findIndex((call) => call.name === "agent_browser_vault_sign_in");
  expect(start >= 0 && signIn > start).toBe(true);
  expect(URL.parse(str(parseObject(browser[start]!.inputJson)["url"]))?.origin === site.origin).toBe(true);
  expect(parseObject(browser[signIn]!.inputJson)["login"] === grantId).toBe(true);
  expect(
    browser.slice(0, signIn).every((call) => ["agent_browser_snapshot", "agent_browser_open"].includes(call.name)),
  ).toBe(true);
  expect(browser.every((call) => !call.images.length)).toBe(true);
  expect(browser.slice(start + 1, signIn).some((call) => call.name === "agent_browser_snapshot")).toBe(true);
  checkActions(browser.slice(signIn + 1), [], site.today);
  checkMasked(browser, site.today);
}

export function checkMasked(browser: ToolCall[], ticket: string, fields = 2) {
  const observation = browser.find((call) => call.name === "agent_browser_snapshot" && call.output.includes(ticket));
  expect((observation?.output.match(/\[private\]/g)?.length ?? 0) >= fields).toBe(true);
}
