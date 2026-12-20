import { computerQuery, type ComputerQuery, type ComputerColumns } from "./storage.ts";
import { clone, create, type DescMessage, type JsonValue, type Message, type MessageShape } from "@bufbuild/protobuf";

import { bots, computerLink as link, ui } from "@canopy/contracts";

import { nodeRef, qualifyId, splitId } from "@canopy/domain/computers";
import { WORKTREE_CLIENT_TIMEOUT_MS } from "@canopy/domain/worktree-timing";

import { Effect, Predicate, Schema } from "effect";

import { SqlClient } from "effect/sql";

import {
  BOT_THREAD_SPAWN,
  BOT_THREAD_SEND,
  BOT_THREAD_START,
  BOT_THREAD_QUESTION,
  BOT_THREAD_REPORT,
  fail,
  qualifyResult,
  SEND_ISOLATED_BOT_MESSAGE,
  START_INDEPENDENT_THREAD,
  type Actor,
  type Arguments,
} from "./agents-context.ts";
import {
  targetKind,
  requireAgentModules,
  requireLinkedModules,
  requiresLinkedModules,
} from "./agents-module-access.ts";
import type { LinkedAgents } from "./agents.ts";
import { linkedMessage, methodNamed, movedItems, qualify, unqualify } from "./remote.ts";
import { ConfigIds } from "../api/routed-config.ts";
import { localAgentSender } from "./agents-senders.ts";
import { PEER_MUTATION_TIMEOUT_MS } from "./timing.ts";
import { unaryTimeout } from "../api/routed-context.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { movedAgentTarget } from "./redirect-ids.ts";

function wireOperation(operation: string, actor: Actor, args: Arguments) {
  if (actor.kind === "thread" && args["bot_origin"] === true) {
    if (operation === "question") return BOT_THREAD_QUESTION;

    if (operation === "report") return BOT_THREAD_REPORT;
  }

  if (actor.kind === "thread" && actor.botOrigin === false) return operation;

  if (operation === START_INDEPENDENT_THREAD) return BOT_THREAD_START;

  if (operation === "spawn") return BOT_THREAD_SPAWN;

  if (operation !== "send") return operation;

  if (args["target_kind"] !== "bot") return BOT_THREAD_SEND;

  return actor.requiresIsolatedBot ? SEND_ISOLATED_BOT_MESSAGE : operation;
}

export async function agentsRemoteSnapshot(
  hostContext: LinkedAgents,
  id: string,
  access?: "bot-thread",
): Promise<ui.ThreadSnapshot> {
  const update = await hostContext.ui(
    "WatchThread",
    create(ui.WatchThreadRequestSchema, { threadId: id, botThreadAccess: access === "bot-thread" }),
    ui.ThreadUpdateSchema,
  );

  return update.change.case === "snapshot" ? update.change.value : fail("Missing thread snapshot");
}

export interface AgentsTransportMethods {
  query<A extends object>(
    statement: ComputerQuery,
    parameters?: unknown[],
    columns?: ComputerColumns,
  ): Promise<readonly A[]>;
  machine(node: string): Promise<string>;
  call(
    node: string,
    operation: string,
    actor: Actor,
    callId: string,
    args: Arguments,
    followed?: boolean,
    onRedirect?: (home: string) => void,
  ): Promise<JsonValue>;
  redirect(args: Arguments): void;
  peer(ref: string): Promise<string>;
  /** Validate the destination and return the project reference its home can resolve. */
  sameHome(node: string, args: Arguments): Promise<string>;
  ui<D extends DescMessage>(
    name: string,
    request: Message,
    output: D,
    home?: string,
    signal?: AbortSignal,
  ): Promise<MessageShape<D>>;
  snapshot(id: string, access?: "bot-thread"): Promise<ui.ThreadSnapshot>;
  thread(id: string, access?: "bot-thread"): Promise<ui.Thread>;
  exchange(id: string): Promise<bots.BotMessage[]>;
  exchangeView(request: bots.ReadBotExchangeRequest): Promise<bots.ReadBotExchangeResponse>;
}

export const agentsTransportMethods: AgentsTransportMethods = {
  query<A extends object>(
    this: LinkedAgents,
    statement: ComputerQuery,
    parameters: unknown[] = [],
    columns?: ComputerColumns,
  ): Promise<readonly A[]> {
    return this.scope.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* computerQuery<A>(sql, statement, parameters, columns);
      }).pipe(queryFamily("agents.store"), queryRpc),
    );
  },

  async machine(this: LinkedAgents, node: string): Promise<string> {
    const peer = node && (await this.gateway.computers?.computer(node));

    return peer ? peer.displayName || peer.name : "This computer";
  },

  async call(
    this: LinkedAgents,
    node: string,
    operation: string,
    actor: Actor,
    callId: string,
    args: Arguments,
    followed = false,
    onRedirect?: (home: string) => void,
  ): Promise<JsonValue> {
    const computers = this.gateway.computers;

    if (!computers) return fail("That computer is no longer linked");

    if (operation !== "question" && operation !== "report")
      await requireAgentModules(this, actor.kind, targetKind(operation, args));

    const sender =
      actor.sender ?? (["spawn", "send"].includes(operation) ? await localAgentSender(this, actor) : undefined);

    const timeout =
      operation === START_INDEPENDENT_THREAD && args["workspace_mode"] !== "checkout"
        ? WORKTREE_CLIENT_TIMEOUT_MS
        : PEER_MUTATION_TIMEOUT_MS;

    // send defaults to a thread. The restricted wire operation requires an explicit destination kind.
    const wireArgs =
      operation === "send" && args["target_kind"] === undefined ? { ...args, target_kind: "thread" } : args;

    try {
      for await (const result of computers.remote(
        node,
        link.LinkedAgentsService.method.callAgentBus,
        create(link.LinkedAgentCallSchema, {
          operation: wireOperation(operation, actor, wireArgs),
          callId,
          actorId: actor.id,
          actorKind: actor.kind,
          hops: actor.hops,
          ...(sender && { sender }),
          argumentsJson: JSON.stringify({ ...wireArgs, sender_name: actor.name }),
        }),
        AbortSignal.timeout(timeout),
      ))
        return qualifyResult(
          Schema.decodeUnknownSync(Schema.MutableJson)(
            JSON.parse(linkedMessage(link.LinkedAgentResultSchema, result).resultJson),
          ),
          node,
        );
    } catch (error) {
      // The target moved (stage 8): learn its new home and deliver there once, when it is a partner of this computer.
      const moved = movedItems(error);
      const target = movedAgentTarget(operation, args);

      if (followed || actor.stayOnHome || !moved || !target) throw error;

      const applicable = moved.filter(
        (i) => i.fromNodeId === node && i.kind === target.kind && i.itemId.toLowerCase() === target.id.toLowerCase(),
      );

      if (!applicable.length) throw error;
      await computers.redirects.learn(node, applicable);
      const home = computers.redirects.resolve(target.kind, qualifyId(target.id, node))?.home_node_id;

      if (!home || home === node || !(await computers.store.peer(home))) throw error;

      if (operation === "send") {
        const pending = await this.query(
          `UPDATE computer_agent_calls SET peer_node_id=$3 WHERE owner_user_id=$1 AND peer_node_id=$2
          AND call_id=$4 AND direction='outgoing' AND operation='send' AND result IS NULL AND NOT detached
          AND actor_id=$5 AND actor_kind=$6 AND target_id=$7 AND target_kind=$8 RETURNING call_id`,
          [this.owner, node, home, callId, actor.id, actor.kind, target.id, target.kind],
        );

        if (!pending.length) throw error;
        onRedirect?.(home);
      }

      return this.call(home, operation, actor, callId, args, true);
    }

    return fail("The other computer sent no answer");
  },

  /** Old ids of moved threads and bots in a tool's arguments name their new home (stage 8). */
  redirect(this: LinkedAgents, args: Arguments): void {
    const redirects = this.gateway.computers?.redirects;

    if (!redirects?.size) return;

    const threadKind = args["target_kind"] === "bot" ? "bot" : "thread";

    if (Predicate.isString(args["thread_id"])) args["thread_id"] = redirects.map(threadKind, args["thread_id"]);

    if (Predicate.isString(args["bot_id"])) args["bot_id"] = redirects.map("bot", args["bot_id"]);

    if (Array.isArray(args["thread_ids"]))
      args["thread_ids"] = args["thread_ids"].map((v) => (Predicate.isString(v) ? redirects.map("thread", v) : v));
  },

  async peer(this: LinkedAgents, ref: string): Promise<string> {
    const node = splitId(ref).node;

    if (!node || !this.gateway.computers) return fail("Choose a target on a linked computer");

    return (await this.gateway.computers.resolve(node)).node_id;
  },

  async sameHome(this: LinkedAgents, node: string, args: Arguments): Promise<string> {
    const projects = await (await ConfigIds.for(this.gateway, node)).projects();

    for (const key of ["workspace_id", "project_id", "thread_id", "bot_id", "worker_id", "request_id"]) {
      const value = args[key];

      if (!Predicate.isString(value) || !value) continue;

      if (key === "project_id" && projects.known.has(value)) continue;

      if (splitId(value).node !== nodeRef(node)) return fail("Choose targets on the same linked computer");
    }

    const project = args["project_id"];

    if (!Predicate.isString(project)) return "";

    return projects.known.has(project) ? projects.toGlobal(project) : splitId(project).id;
  },

  async ui<D extends DescMessage>(
    this: LinkedAgents,
    name: string,
    request: Message,
    output: D,
    home?: string,
    signal?: AbortSignal,
  ): Promise<MessageShape<D>> {
    if (requiresLinkedModules(request)) await requireLinkedModules(this);
    const method = methodNamed(name)!;

    const node =
      home ??
      (await this.peer(String(Object.values(request).find((v) => Predicate.isString(v) && splitId(v).node) ?? "")));

    const outbound = clone(method.input, request);
    const ids = await ConfigIds.for(this.gateway, node);
    unqualify(method.input, outbound, node, (await ids.projects()).known);
    await ids.map(method.input, outbound, "toGlobal");

    for await (const result of this.gateway.computers!.remote(
      node,
      method,
      outbound,
      signal ?? AbortSignal.timeout(unaryTimeout(method, outbound)),
    )) {
      qualify(output, result, node);
      await ids.map(output, result, "toLocal");

      return linkedMessage(output, result);
    }

    return fail("The other computer sent no answer");
  },

  async snapshot(this: LinkedAgents, id: string, access?: "bot-thread"): Promise<ui.ThreadSnapshot> {
    if (!splitId(id).node) {
      const abort = new AbortController();

      try {
        for await (const update of this.gateway.watchThread(id, abort.signal))
          if (update.change.case === "snapshot") return update.change.value;
      } finally {
        abort.abort();
      }

      return fail("Missing thread snapshot");
    }

    return agentsRemoteSnapshot(this, id, access);
  },

  async thread(this: LinkedAgents, id: string, access?: "bot-thread"): Promise<ui.Thread> {
    return splitId(id).node
      ? (
          await this.ui(
            "GetThread",
            create(ui.GetThreadRequestSchema, { threadId: id, botThreadAccess: access === "bot-thread" }),
            ui.GetThreadResponseSchema,
          )
        ).thread!
      : this.gateway.getThread(id);
  },

  async exchange(this: LinkedAgents, id: string): Promise<bots.BotMessage[]> {
    return (await this.exchangeView(create(bots.ReadBotExchangeRequestSchema, { exchangeId: id }))).messages;
  },

  async exchangeView(this: LinkedAgents, request: bots.ReadBotExchangeRequest): Promise<bots.ReadBotExchangeResponse> {
    const id = request.exchangeId;
    const ref = splitId(id);
    let node = ref.node ? await this.peer(id) : "";

    if (!node)
      node =
        (
          await this.query<{ peer_node_id: string }>(
            "SELECT peer_node_id FROM computer_agent_calls WHERE owner_user_id=$1 AND call_id=$2 AND direction='outgoing' AND actor_kind='bot' AND target_kind='bot' AND NOT detached",
            [this.owner, id],
          )
        )[0]?.peer_node_id ?? "";

    if (!node) return this.gateway.bots.exchangeView(request);

    if (!this.gateway.computers!.reachable().includes(node))
      return create(bots.ReadBotExchangeResponseSchema, {
        messages: (await this.gateway.computers!.botMirror.conversations(node)).flatMap((c) =>
          c.messages.filter((m) => m.exchangeId === qualifyId(ref.id, node)),
        ),
      });

    return await this.ui(
      "ReadBotExchange",
      create(bots.ReadBotExchangeRequestSchema, { ...request, exchangeId: qualifyId(ref.id, node) }),
      bots.ReadBotExchangeResponseSchema,
    );
  },
};
