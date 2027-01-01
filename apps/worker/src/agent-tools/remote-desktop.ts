import { create } from "@bufbuild/protobuf";
import {
  AgentTool,
  AgentToolOutputSchema,
  AgentToolSessionDefaultsSchema,
  type AgentToolOutput,
  type RemoteDesktopCall,
  type RunAgentTool,
} from "@canopy/contracts";
import { desktopError } from "@canopy/domain/remote-desktop-errors";
import { MAX_PENDING, requestDeadline } from "../agent-tools-mcp/protocol.ts";
import { AutomationStdio } from "../agent-tools-mcp/stdio.ts";
import type { GatewayLink } from "../gateway-link/index.ts";
import type { DesktopCursors } from "./desktop-cursor.ts";
import { desktopSessionState } from "./desktop-session.ts";
import type { AgentTools } from "./index.ts";
import type { AgentToolLifecycle } from "./lifecycle.ts";
import { toolEnvironment } from "./paths.ts";
import { agentProbeOptions, type AgentToolsOptions } from "./reports.ts";
import { AgentToolBusy, serializeAgentTool } from "./queue.ts";
import {
  desktopFailure,
  executeRemoteDesktop,
  remoteDesktopCall,
  validDesktopScope,
  type DesktopRuntime,
} from "./remote-desktop-policy.ts";

type Link = Pick<GatewayLink, "closed">;

type Request = NonNullable<ReturnType<typeof remoteDesktopCall>>;

interface Session extends DesktopRuntime {
  readonly key: string;
  timer?: ReturnType<typeof setTimeout>;
}

const maximumSessions = 8;
const idleMs = 180_000;

// Includes waiting for earlier work, initialization and the optional foreground attempt.
const commandMs = 80_000;

/** A gateway admission belongs to one command, one link and one private bot or thread turn. */
export class RemoteDesktops {
  readonly #sessions = new Map<string, Session>();
  readonly #active = new Map<string, AbortController>();
  readonly #retired = new Map<string, { expires: number }>();
  #link: Link | undefined;
  #closing = Promise.resolve();
  #stopped = false;

  constructor(
    private readonly tools: Pick<AgentTools, "localMcpServers">,
    private readonly lifecycle: AgentToolLifecycle,
    private readonly cursors: DesktopCursors,
    private readonly options: AgentToolsOptions,
  ) {}

  attach(link: Link) {
    if (this.#stopped || this.#link === link) return;

    if (this.#link) this.detach(this.#link);
    this.#link = link;
    void link.closed.then(() => this.detach(link));
  }

  detach(link: Link) {
    if (link !== this.#link) return;
    this.#link = undefined;
    this.#retired.clear();

    for (const controller of this.#active.values()) controller.abort();

    for (const session of this.#sessions.keys()) this.#drop(session);
  }

  close() {
    this.#stopped = true;

    if (this.#link) this.detach(this.#link);

    return this.#closing;
  }

  #drop(session: string) {
    const slot = this.#sessions.get(session);

    if (!slot) return;
    this.#sessions.delete(session);
    clearTimeout(slot.timer);
    this.#closing = Promise.allSettled([this.#closing, slot.stdio.close()]).then(() => {});

    try {
      this.cursors.end(session);
    } catch {
      // An unreadable pointer preference must not prevent other sessions from closing.
    }
  }

  #open(session: string, mcp: RemoteDesktopCall) {
    const defaults = create(AgentToolSessionDefaultsSchema, {
      desktop: { allowPhysicalInput: mcp.allowPhysicalInput },
    });

    const [server] = this.tools.localMcpServers([AgentTool.DESKTOP], session, defaults);

    if (!server?.configure || server.scope?.session !== session || server.scope.tool !== AgentTool.DESKTOP) return;
    // Neither a change in permissions nor a different executable may inherit background evidence or a headed child.
    const key = JSON.stringify([server.command, server.args, mcp.allowLockedUse, mcp.grantRevision]);
    const current = this.#sessions.get(session);

    if (current?.key === key) {
      clearTimeout(current.timer);
      delete current.timer;
      this.#sessions.delete(session);
      this.#sessions.set(session, current);

      return current;
    }

    this.#drop(session);

    if (this.#sessions.size >= maximumSessions) {
      // Only idle sessions have a timer. Never evict another session while it waits for an unlock.
      const oldest = [...this.#sessions].find(([, slot]) => slot.timer);

      if (!oldest) throw new AgentToolBusy();
      this.#drop(oldest[0]);
    }

    // No Windows elevation channel is ever available to this endpoint.
    const probe = agentProbeOptions(this.options);
    const env = toolEnvironment(probe.env ?? process.env);
    const stdio = new AutomationStdio({ ...server, openInput: undefined }, env);
    const slot: Session = { key, stdio, env, platform: probe.platform ?? process.platform };
    this.#sessions.set(session, slot);

    return slot;
  }

  async #execute(session: string, request: Request, signal: AbortSignal, live: () => boolean) {
    const { operation } = request;

    if (!live()) return desktopFailure(operation, desktopError.denied);
    const slot = this.#open(session, request.mcp);

    if (!slot) return desktopFailure(operation, desktopError.unsupported);

    try {
      // Reserve the slot synchronously, then join any retiring native children before starting another.
      await this.#closing;

      if (!live()) {
        this.#drop(session);

        return desktopFailure(operation, desktopError.denied);
      }

      const output = await executeRemoteDesktop(slot, request, signal, live);

      if (!live()) {
        this.#drop(session);

        return desktopFailure(operation, desktopError.uncertain);
      }

      slot.timer = setTimeout(() => this.#drop(session), idleMs);
      slot.timer.unref();

      return output;
    } catch {
      this.#drop(session);

      return desktopFailure(operation, desktopError.uncertain);
    }
  }

  async run(
    command: RunAgentTool,
    commandId: string,
    link: Link | undefined,
    connected: () => boolean,
  ): Promise<AgentToolOutput> {
    const { operation, session, target } = command;

    if (!link || link !== this.#link || !connected()) return desktopFailure(operation, desktopError.denied);

    if (!validDesktopScope(command)) return desktopFailure(operation, desktopError.arguments);

    const cancel = operation === "cancel-desktop" && !command.desktopMcp;
    const id = cancel ? target : commandId;

    if (!id || id.length > 128) return desktopFailure(operation, desktopError.arguments);
    const key = session + "/" + id;
    const now = performance.now();

    // A revocation can overtake admission. Retain the command ID only, never arguments or results.
    for (const [prior, { expires }] of this.#retired) {
      if (expires > now) break;
      this.#retired.delete(prior);
    }

    if (cancel) {
      this.#active.get(key)?.abort();
      this.#retired.delete(key);
    }

    if (!cancel && (this.#retired.has(key) || this.#active.has(key)))
      return desktopFailure(operation, desktopError.denied);

    if (this.#retired.size >= 4096 || (!cancel && this.#active.size >= MAX_PENDING))
      return desktopFailure(operation, desktopError.busy);
    const admission = { expires: now + commandMs };
    this.#retired.set(key, admission);

    if (cancel) return create(AgentToolOutputSchema, { operation });

    let request: Request | undefined;

    try {
      request = remoteDesktopCall(command);
    } catch {
      return desktopFailure(operation, desktopError.arguments);
    }

    if (!request) return desktopFailure(operation, desktopError.arguments);

    const controller = new AbortController();
    this.#active.set(key, controller);
    const deadline = requestDeadline([controller.signal], commandMs);

    // A verified snapshot can outlive its request. A late cancellation also revokes its reference proof.
    const live = () =>
      this.#link === link &&
      this.#retired.get(key) === admission &&
      connected() &&
      !deadline.signal.aborted &&
      performance.now() < admission.expires &&
      !this.lifecycle.isClosed(session);

    const execute = () => this.#execute(session, request, deadline.signal, live);

    // Read-only waits keep their own session reserved, leaving other desktops and CLI operations available.
    const wait =
      request.operation === "mcp" && (request.name === desktopSessionState.name || request.name === "desktop_wait");

    const dispatch = wait ? execute : () => serializeAgentTool("operations", execute, 2_500);

    try {
      return await this.lifecycle.run(session, () => serializeAgentTool("remote-desktop:" + session, dispatch, 2_500));
    } catch (error) {
      return desktopFailure(
        operation,
        error instanceof AgentToolBusy && live() ? desktopError.busy : desktopError.denied,
      );
    } finally {
      deadline.dispose();
      this.#active.delete(key);
    }
  }
}
