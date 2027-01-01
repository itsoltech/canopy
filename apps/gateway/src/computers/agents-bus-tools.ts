import { providerOf } from "@canopy/domain/harnesses";
import { SANDBOX_DERIVATION_UNAVAILABLE, threadSandbox } from "../store/thread-sandbox.ts";
import { create, toJson, type JsonValue } from "@bufbuild/protobuf";

import { Code, ConnectError } from "@connectrpc/connect";

import { ui, type AgentToolCall } from "@canopy/contracts";

import { agentBusToolsFor, authorizeBusCall, DEFAULT_BUS_LIMITS, type AgentBusCall } from "@canopy/domain";

import { AGENT_BUS, qualifyId, splitId } from "@canopy/domain/computers";

import { Predicate, Schema } from "effect";

import { AgentBusStore, type ThreadRow } from "../store/index.ts";

import {
  agentsState,
  requireLinkedChainCapacity,
  fail,
  record,
  text,
  type Actor,
  type Arguments,
  type Reference,
} from "./agents-context.ts";
import { targetKind, requireAgentModules, requireLinkedModules } from "./agents-module-access.ts";
import type { LinkedAgents } from "./agents.ts";
import { messageLinkedDelegatingBot } from "./delegating-bot.ts";
import { PEER_READ_TIMEOUT_MS } from "./timing.ts";
import { refuseRemoteAutomation } from "../worktrees/index.ts";
import { permissionModeOf } from "../store/ui-mappers.ts";
import { delegatedInstanceId, linkedProvider } from "./agents-provider.ts";
import { sendLinkedThreadMessage } from "./linked-thread-message.ts";
import { invalidateLinkedThreadControls } from "./bot-thread-approvals.ts";
import { botDesktopOrigin } from "../bots/desktop-origin.ts";

export interface AgentsBusToolsMethods {
  extend(call: AgentBusCall, caller: ThreadRow, result: JsonValue): Promise<JsonValue>;
  tool(request: AgentToolCall, call: AgentBusCall, caller: ThreadRow): Promise<JsonValue | undefined>;
  send(node: string, operation: string, actor: Actor, callId: string, args: Arguments): Promise<JsonValue>;
}

function requireLocalAudienceTarget(call: AgentBusCall, caller: ThreadRow) {
  const args: Arguments = call.args;

  const ids = [
    args["workspace_id"],
    args["thread_id"],
    args["request_id"],
    ...(call.tool === "wait_threads" ? call.args.thread_ids : []),
  ];

  if (
    (call.tool === "message_delegating_bot" && caller.remote_parent_kind === "bot") ||
    ids.some((id) => Predicate.isString(id) && splitId(id).node) ||
    (call.tool === "send_message" && call.args.target_kind === "bot")
  )
    fail("Choose a thread delegated from this conversation on this computer.");
}

export const agentsBusToolsMethods: AgentsBusToolsMethods = {
  async extend(this: LinkedAgents, call: AgentBusCall, caller: ThreadRow, result: JsonValue): Promise<JsonValue> {
    if (call.tool === "list_agents" && !call.args.project && !call.args.worker && !caller.memory_audience)
      return { ...record(result), linked_computers: await this.catalog() };

    if (call.tool !== "list_threads" || !this.gateway.computers) return result;
    const list = record(result);
    const threads = list["threads"];

    if (!Array.isArray(threads)) return fail("Invalid linked thread list");

    if (call.args.scope === "all") {
      const others = await this.gateway.gather<ui.ListThreadsResponse>(
        "ListThreads",
        create(ui.ListThreadsRequestSchema),
        AbortSignal.timeout(PEER_READ_TIMEOUT_MS),
      );

      for (const response of others)
        for (const t of response.threads) {
          if (!this.gateway.computers.capabilities(t.nodeId).includes(AGENT_BUS)) continue;

          if (call.args.query && !t.title.toLowerCase().includes(call.args.query.toLowerCase())) continue;
          const machine = await this.gateway.computers.computer(t.nodeId);
          threads.push({
            thread_id: t.id,
            title: t.title,
            status: t.status,
            machine: machine?.displayName || machine?.name || "Linked computer",
          });
        }
    } else {
      const refs = await this.query<Reference>(
        "SELECT * FROM computer_agent_calls WHERE owner_user_id=$1 AND direction='outgoing' AND actor_id=$2 AND parent_link AND NOT detached",
        [this.owner, caller.id],
        { json: ["result"], flags: ["parent_link"] },
      );

      for (const r of refs)
        threads.push({ thread_id: qualifyId(r.target_id, r.peer_node_id), parent_thread_id: caller.id, remote: true });
    }

    return Schema.decodeUnknownSync(Schema.MutableJson)(list);
  },

  async tool(
    this: LinkedAgents,
    request: AgentToolCall,
    call: AgentBusCall,
    caller: ThreadRow,
  ): Promise<JsonValue | undefined> {
    this.redirect(call.args);

    if (call.tool === "send_message" && call.args.files && splitId(call.args.thread_id).node)
      return fail("Files can only be sent to threads on this gateway. Choose a local thread or send text only.");

    if (caller.memory_audience) requireLocalAudienceTarget(call, caller);

    if (call.tool === "message_delegating_bot" && caller.remote_parent_kind === "bot") {
      if (call.args.attachment_paths?.length)
        return fail("This bot is on a linked computer. Send the message without attachments.");

      return messageLinkedDelegatingBot(this, request, caller, call.args.text);
    }

    if (call.tool === "wait_threads" && call.args.thread_ids.some((id) => splitId(id).node)) {
      return await waitLinkedThreads(this, request, call, caller);
    }

    const args: Arguments = call.args;

    const ref = [args["workspace_id"], args["thread_id"], args["request_id"]].find(Predicate.isString) ?? "";

    if (!splitId(ref).node) {
      if (call.tool === "send_message" && call.args.target_kind === "bot") await requireLinkedModules(this);

      return undefined;
    }

    if (caller.owner_user_id !== this.owner) return fail("Thread not found");

    if (!agentBusToolsFor(caller.remote_parent_ref ? 1 : caller.depth).includes(call.tool))
      return fail("Side threads cannot control or spawn other threads");

    const { facts } = await this.scope.run(
      AgentBusStore.use((s) =>
        s.facts({
          source: {
            callId: request.callId,
            threadId: request.threadId,
            turnId: request.turnId,
            itemId: request.itemId,
          },
          targetIds: [],
        }),
      ),
    );

    if (facts.caller.archived) return fail("This thread is archived");

    const actor: Actor = {
      id: caller.id,
      kind: "thread",
      hops: facts.callerHops + 1,
      name: caller.title,
      sourceTurnId: request.turnId,
    };

    requireLinkedChainCapacity(actor.hops, true);

    const node = await this.peer(ref);
    const projectId = await this.sameHome(node, args);

    if (call.tool === "spawn_thread") {
      const blocked = remoteSpawnRestriction(caller, call.args);

      if (blocked) return fail(blocked);

      if (!this.gateway.computers!.reachable().includes(node)) throw await this.gateway.computers!.unavailable(node);

      if (!this.gateway.computers!.capabilities(node).includes(AGENT_BUS))
        return fail(`${await this.machine(node)} needs an update for linked bots and agents`);
      const decision = authorizeBusCall(call, facts);

      if (!decision.allowed) return fail(decision.reason);

      const refs = await this.query<Reference>(
        "SELECT * FROM computer_agent_calls WHERE owner_user_id=$1 AND direction='outgoing' AND actor_id=$2 AND target_id IS NOT NULL AND parent_link AND NOT detached",
        [this.owner, caller.id],
        { json: ["result"], flags: ["parent_link"] },
      );

      const active = await Promise.all(
        refs.map(async (r) => {
          try {
            return !(await this.thread(qualifyId(r.target_id, r.peer_node_id))).archivedAt;
          } catch (error) {
            // Missing/deleted children free a slot. An unreachable home is unknown,
            // so conservatively retain its slot until its state can be read again.
            return !(error instanceof ConnectError && error.code === Code.NotFound);
          }
        }),
      );

      if (facts.callerChildren + active.filter(Boolean).length >= DEFAULT_BUS_LIMITS.maxChildrenPerThread)
        return fail("Side thread limit (8) reached; close finished threads first");

      const selected = await linkedProvider(this, node, call.args.workspace_id!, caller.provider, call.args.provider);

      const [provider, instance = "native"] = (
        selected ?? `${caller.provider}/${caller.provider_profile_id || "native"}`
      ).split("/");

      return this.gateway.withTurnPermissionMutation(caller.id, async () => {
        const access = await linkedSpawnPermission(this, request, caller, call.args.permission_mode);

        return this.send(node, "spawn", actor, request.callId, {
          request: toJson(
            ui.CreateThreadRequestSchema,
            create(ui.CreateThreadRequestSchema, {
              workspaceId: splitId(call.args.workspace_id!).id,
              projectId,
              title: call.args.title,
              initialMessage: call.args.prompt,
              provider: providerOf(provider),
              providerProfileId: await delegatedInstanceId(this, node, providerOf(provider), instance, "toGlobal"),
              model: call.args.model ?? "",
              effort: call.args.effort ?? "",
              serviceTier: remoteSpawnServiceTier(caller, call.args, provider, instance),
              clientRequestId: request.callId,
              workspaceMode: ui.WorkspaceMode.CHECKOUT,
              permissionMode: permissionModeOf(access.permissionMode),
            }),
          ),
          instructions: call.args.instructions ?? "",
          permission_mode_note: access.permissionModeNote,
          interactions: call.args.interactions ?? "parent",
          notify: call.args.notify ?? true,
        });
      });
    }

    if (call.tool === "send_message")
      return sendLinkedThreadMessage(this, node, actor, request.callId, caller, call.args);

    if (call.tool === "get_thread" || call.tool === "read_thread")
      return readLinkedThread(this, node, actor, request.callId, call, splitId(ref).id);

    if (call.tool === "answer_interaction")
      return this.call(node, "answer", actor, request.callId, {
        ...call.args,
        request_id: splitId(call.args.request_id).id,
      });

    if (call.tool === "interrupt_thread" || call.tool === "close_thread")
      return this.call(node, call.tool, actor, request.callId, { target: splitId(call.args.thread_id).id });

    return fail("This agent tool is unavailable across computers");
  },

  async send(
    this: LinkedAgents,
    node: string,
    operation: string,
    actor: Actor,
    callId: string,
    args: Arguments,
  ): Promise<JsonValue> {
    // Persist the route before the remote acceptance so even a fast completion has a recipient.
    const computers = this.gateway.computers!;

    if (!computers.reachable().includes(node)) throw await computers.unavailable(node);

    if (!computers.capabilities(node).includes(AGENT_BUS))
      return fail(
        `${(await computers.computer(node))?.name || "The other computer"} needs an update for linked bots and agents`,
      );
    await this.scope.transaction(async () => {
      await requireAgentModules(this, actor.kind, targetKind(operation, args), true);

      if (
        actor.kind === "bot" &&
        !(
          await this.query("SELECT id FROM bots WHERE id=$1 AND owner_user_id=$2 AND deleted_at IS NULL", [
            actor.id,
            this.owner,
          ])
        ).length
      )
        return fail("Bot not found");

      const active = await this.query(
        (d) => `SELECT node_id FROM computer_peers WHERE owner_user_id=$1 AND node_id=$2 ${d.lock}`,
        [this.owner, node],
      );

      if (!active.length) return fail("That computer is no longer linked");
      await this.query(
        `INSERT INTO computer_agent_calls(owner_user_id,peer_node_id,call_id,direction,actor_id,actor_kind,operation,hops,parent_link,source_routine_id,source_routine_title,target_id,target_kind)
        VALUES ($1,$2,$3,'outgoing',$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
        [
          this.owner,
          node,
          callId,
          actor.id,
          actor.kind,
          operation,
          actor.hops,
          operation === "spawn",
          actor.routineId ?? null,
          actor.routineTitle ?? "",
          operation === "send" ? args["target"] : null,
          operation === "send" && args["target_kind"] === "bot" ? "bot" : "thread",
        ],
      );
    });
    const acceptance = acceptLinkedCall(this, node, operation, actor, callId, args);

    if (operation !== "spawn" || actor.kind !== "bot") return acceptance;

    // A fast child may call back before its parent has persisted the authenticated spawn result.
    const key = `${node}:${callId}`;
    const pending = this[agentsState].pendingBotSpawns;
    pending.set(key, acceptance);

    try {
      return await acceptance;
    } finally {
      if (pending.get(key) === acceptance) pending.delete(key);
    }
  },
};

async function readLinkedThread(
  host: LinkedAgents,
  node: string,
  actor: Actor,
  callId: string,
  call: Extract<AgentBusCall, { tool: "get_thread" | "read_thread" }>,
  target: string,
) {
  const result = await host.call(node, call.tool, actor, callId, { ...call.args, target, thread_id: target });

  if (call.tool !== "read_thread" || !call.args.message_cursor) return result;
  // Older homes ignore message_cursor and return the first transcript page.
  const { text, next_cursor } = record(result);

  if (!Predicate.isString(text) || !(next_cursor === null || Predicate.isString(next_cursor)))
    return fail("Update Canopy on the linked computer to read full messages.");

  return { text, next_cursor };
}

async function acceptLinkedCall(
  host: LinkedAgents,
  node: string,
  operation: string,
  actor: Actor,
  callId: string,
  args: Arguments,
) {
  let recipient = node;

  const botOrigin =
    actor.kind === "bot" || !actor.sourceTurnId || (await host.scope.run(botDesktopOrigin(actor.sourceTurnId)));

  const result = await host.call(node, operation, { ...actor, botOrigin }, callId, args, false, (home) => {
    recipient = home;
  });

  const r = record(result);
  await host.query(
    "UPDATE computer_agent_calls SET target_id=$4,target_kind=$5,result=$6 WHERE owner_user_id=$1 AND peer_node_id=$2 AND call_id=$3 AND direction='outgoing'",
    [
      host.owner,
      recipient,
      callId,
      splitId(text(r, "thread_id")).id,
      r["target_kind"] ?? "thread",
      JSON.stringify({ ...r, botOrigin, desktopScratch: args["desktop_scratch_id"] }),
    ],
  );

  if (actor.kind === "bot" && r["target_kind"] === "thread") invalidateLinkedThreadControls(host, actor.id);

  return result;
}

function linkedSpawnPermission(
  host: LinkedAgents,
  request: AgentToolCall,
  caller: ThreadRow,
  requested: Extract<AgentBusCall, { tool: "spawn_thread" }>["args"]["permission_mode"],
) {
  return host.scope.run(
    AgentBusStore.use((s) =>
      s.spawnPermission(
        { callId: request.callId, threadId: request.threadId, turnId: request.turnId, itemId: request.itemId },
        caller,
        requested,
        null,
      ),
    ),
  );
}

async function waitLinkedThreads(
  hostContext: LinkedAgents,
  request: AgentToolCall,
  call: Extract<AgentBusCall, { tool: "wait_threads" }>,
  caller: ThreadRow,
): Promise<JsonValue> {
  if (caller.owner_user_id !== hostContext.owner) return fail("Thread not found");
  const localIds = call.args.thread_ids.filter((id) => !splitId(id).node);

  const { facts } = await hostContext.scope.run(
    AgentBusStore.use((s) =>
      s.facts({
        source: {
          callId: request.callId,
          threadId: request.threadId,
          turnId: request.turnId,
          itemId: request.itemId,
        },
        targetIds: localIds,
        tool: call.tool,
      }),
    ),
  );

  const decision = authorizeBusCall({ tool: "wait_threads", args: { ...call.args, thread_ids: localIds } }, facts);

  if (!decision.allowed) return fail(decision.reason);
  const actor: Actor = { id: caller.id, kind: "thread", hops: 0, name: caller.title };

  const summaries = async () =>
    Promise.all(
      call.args.thread_ids.map(async (id) => {
        if (!splitId(id).node) return { ...(await hostContext.scope.run(AgentBusStore.use((s) => s.summary(id)))) };
        const node = await hostContext.peer(id);

        const owned = await hostContext.query(
          "SELECT call_id FROM computer_agent_calls WHERE owner_user_id=$1 AND peer_node_id=$2 AND actor_id=$3 AND target_id=$4 AND parent_link AND direction='outgoing' AND NOT detached",
          [hostContext.owner, node, caller.id, splitId(id).id],
        );

        if (!owned.length) return fail("Thread not found in your thread tree");

        return hostContext.call(node, "get_thread", actor, request.callId, { target: splitId(id).id });
      }),
    );

  const deadline = Date.now() + (call.args.timeout_seconds ?? 120) * 1000;

  for (;;) {
    const threads = await summaries();
    const ready = threads.map((t) => record(t)["settled"] === true || Number(record(t)["waiting_for_parent"]) > 0);
    const done = call.args.until === "all" ? ready.every(Boolean) : ready.some(Boolean);

    if (done || Date.now() >= deadline) return { done, threads };
    await Bun.sleep(250);
  }
}

function remoteSpawnServiceTier(
  caller: ThreadRow,
  args: Extract<AgentBusCall, { tool: "spawn_thread" }>["args"],
  provider: string | undefined,
  instance: string,
) {
  if (args.service_tier !== undefined) return args.service_tier;

  return provider !== "acp" &&
    provider === caller.provider &&
    instance === (caller.provider_profile_id || "native") &&
    (args.model === undefined || args.model === (caller.settings.model ?? ""))
    ? (caller.settings.serviceTier ?? "")
    : "";
}

function remoteSpawnRestriction(caller: ThreadRow, args: Extract<AgentBusCall, { tool: "spawn_thread" }>["args"]) {
  if (args.role) return "Project roles can delegate within the caller's project workspace.";

  if (threadSandbox(caller)) return SANDBOX_DERIVATION_UNAVAILABLE;
  refuseRemoteAutomation(args.workspace_mode, args.fork);

  return undefined;
}
