import { create, toJson, type DescMessage, type JsonValue, type Message } from "@bufbuild/protobuf";

import { bots, ui } from "@canopy/contracts";

import { AGENT_BUS, nodeRef, splitId } from "@canopy/domain/computers";

import { linkedModulesConnected, requireLinkedModules } from "./agents-module-access.ts";
import { LINKED_BOT_AUTOMATION, LINKED_DESKTOP_REVISION } from "./capabilities.ts";
import type { LinkedAgents } from "./agents.ts";
import { linkedMessage, methodNamed } from "./remote.ts";
import { PEER_CATALOG_BUDGET_MS, PEER_READ_TIMEOUT_MS } from "./timing.ts";
import { single } from "../api/routed-context.ts";

type OverviewAccess = "bot-thread" | "bot-automation" | "thread-desktop";

export interface AgentsCatalogMethods {
  catalog(): Promise<JsonValue[]>;
  overview(access?: OverviewAccess, desktopWorkerId?: string): Promise<ui.GetOverviewResponse>;
}

export const agentsCatalogMethods: AgentsCatalogMethods = {
  async catalog(this: LinkedAgents): Promise<JsonValue[]> {
    const computers = this.gateway.computers;

    if (!computers) return [];
    const [snapshot, connected] = await Promise.all([computers.snapshot(), linkedModulesConnected(this)]);
    const peers = snapshot.peers;
    // Bot names require live authorization on each home. Give all peers one budget for this
    // optional part of list_agents, so a stalled home cannot delay the local tool result.
    const signal = AbortSignal.timeout(PEER_CATALOG_BUDGET_MS);

    const results = await Promise.all(
      peers.map(async (p) => {
        const machine = { node_id: p.nodeId, machine: p.displayName || p.name, status: p.status };

        const reachable = computers.reachable().includes(p.nodeId);
        const availability = reachable ? {} : { error: (await computers.unavailable(p.nodeId)).rawMessage };

        if (!p.capabilities.includes(AGENT_BUS))
          return { ...machine, error: `${machine.machine} needs an update for linked bots and agents` };

        const get = <D extends DescMessage>(name: string, request: Message, output: D) => {
          const method = methodNamed(name)!;

          const result = computers.reads.read(
            p.nodeId,
            method,
            request,
            (signal) => single(this.gateway.forward(p.nodeId, method, request, signal)),
            undefined,
            reachable,
          );

          return result ? linkedMessage(output, result) : undefined;
        };

        try {
          const [overview, models] = [
            get("GetOverview", create(ui.GetOverviewRequestSchema), ui.GetOverviewResponseSchema),
            get("ListModels", create(ui.ListModelsRequestSchema), ui.ListModelsResponseSchema),
          ];

          // An unavailable peer can still appear in the catalog without its bot list.
          const botList =
            connected && reachable
              ? await this.ui(
                  "ListBots",
                  create(bots.ListBotsRequestSchema, { botThreadAccess: true }),
                  bots.ListBotsResponseSchema,
                  p.nodeId,
                  signal,
                ).catch(() => undefined)
              : undefined;

          return {
            ...machine,
            ...availability,
            loading: reachable && (!overview || !models || (connected && !botList && signal.aborted)),
            projects: overview?.projects.map((v) => toJson(ui.ProjectSchema, { ...v, imageBase64: "" })) ?? [],
            workers:
              overview?.workers.map((w) => ({ worker_id: w.id, name: w.name, online: reachable && w.online })) ?? [],
            bots: botList?.bots.map((b) => ({ bot_id: b.id, name: b.configuration?.name ?? "Bot" })) ?? [],
            models: models ? toJson(ui.ListModelsResponseSchema, models) : {},
          };
        } catch {
          return { ...machine, error: "Computer unavailable; try again while connected" };
        }
      }),
    );

    return results;
  },

  async overview(
    this: LinkedAgents,
    access?: OverviewAccess,
    desktopWorkerId?: string,
  ): Promise<ui.GetOverviewResponse> {
    if (access === "bot-thread") await requireLinkedModules(this);
    const computers = this.gateway.computers;

    if (!computers) return this.gateway.overview(access === "bot-automation");

    const { peers } = await computers.snapshot();
    const method = methodNamed("GetOverview")!;
    const request = create(ui.GetOverviewRequestSchema, { botThreadAccess: access === "bot-thread" });
    const selected = desktopWorkerId ? splitId(desktopWorkerId).node : undefined;

    const sources = peers.filter(
      (p) =>
        (!desktopWorkerId || nodeRef(p.nodeId) === selected) && computers.capabilities(p.nodeId).includes(AGENT_BUS),
    );

    const live = new Map<string, Promise<ui.GetOverviewResponse | undefined>>();

    // A cold background read would omit the requested computer from the first list_workers result.
    // Fetch reachable homes under one deadline and keep the peer order stable.
    if (access === "bot-automation" || access === "thread-desktop") {
      const signal = AbortSignal.timeout(PEER_READ_TIMEOUT_MS);

      for (const peer of sources) {
        const { nodeId } = peer;

        if (!computers.reachable().includes(nodeId)) continue;

        if (
          access === "thread-desktop" &&
          (peer.viaNodeId ||
            !peer.shareConfig ||
            !peer.peerShareConfig ||
            !computers.hello().capabilities.includes(LINKED_DESKTOP_REVISION) ||
            !computers.capabilities(nodeId).includes(LINKED_DESKTOP_REVISION))
        )
          continue;

        const botAutomation =
          access === "bot-automation" &&
          computers.hello().capabilities.includes(LINKED_BOT_AUTOMATION) &&
          !peer.viaNodeId &&
          peer.shareConfig &&
          peer.peerShareConfig &&
          computers.capabilities(nodeId).includes(LINKED_BOT_AUTOMATION);

        const query = create(ui.GetOverviewRequestSchema, { botAutomation });
        live.set(
          nodeId,
          this.ui("GetOverview", query, ui.GetOverviewResponseSchema, nodeId, signal)
            .then((response) => {
              if (!botAutomation)
                for (const worker of response.workers)
                  for (const entry of worker.agentTools) entry.botGrantRevision = "";

              return response;
            })
            .catch(() => undefined),
        );
      }
    }

    const own = await this.gateway.overview(access === "bot-automation");

    if (access === "bot-automation" || access === "thread-desktop") own.computers = peers;

    for (const { nodeId: node } of sources) {
      try {
        const reachable = computers.reachable().includes(node);

        if (access === "thread-desktop" && !live.has(node)) continue;

        const response =
          access === "bot-thread"
            ? reachable && (await this.ui("GetOverview", request, ui.GetOverviewResponseSchema, node))
            : live.has(node)
              ? await live.get(node)
              : computers.reads.read(
                  node,
                  method,
                  request,
                  (signal) => single(this.gateway.forward(node, method, request, signal)),
                  undefined,
                  reachable,
                );

        if (response) {
          const overview = linkedMessage(ui.GetOverviewResponseSchema, response);
          own.workers.push(...overview.workers.map((worker) => ({ ...worker, online: reachable && worker.online })));
          own.projects.push(...overview.projects);
        }
      } catch {
        /* disconnected while gathering */
      }
    }

    return own;
  },
};
