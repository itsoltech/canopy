import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  type AgentToolCall,
  AgentToolResultSchema,
  type AgentToolResult,
  type PermissionMode,
  type ThreadEvent,
  type ThreadSpec,
  TurnOutcome,
} from "@canopy/contracts";
import { Option } from "effect";
import { SSH_SHELL } from "../providers/ssh-shell-tool.ts";
import { SshShells } from "./ssh-shells.ts";
import { THREAD_SHELL, decodeShellCommand, type ThreadShellSpec } from "../providers/thread-shell-tool.ts";
import { approveShellRequest, validShellCommand, validShellDirectory } from "./shell-approval.ts";
import type { HostContext } from "./host-context.ts";
import { secretPatterns, projectSecretJournalValues, redactSecretText } from "./project-secret-guard.ts";
import { threadSecretOutputGuard } from "./thread-secrets.ts";
import { shellRealPath } from "./thread-shell-environment.ts";
import { launchThreadShell, shellPolicy, type ShellPolicy } from "./thread-shell-policy.ts";
import type { ThreadShellProcess } from "./thread-shell-process.ts";

const IDLE_MS = 15 * 60_000;
const unavailable = "The persistent shell is unavailable for this turn. Use the agent’s native tools.";
const interrupted = "The shell request was cancelled. No command was sent.";

interface Turn {
  readonly spec: ThreadSpec;
  readonly turnId: string;
  readonly mode: PermissionMode;
  readonly current: () => boolean;
  readonly scope: string;
  readonly policy: ShellPolicy;
  readonly cancel: AbortController;
  readonly calls: Set<string>;
  busy: boolean;
  pendingChanges: number;
  appliedMode: PermissionMode | undefined;
}

interface Session {
  readonly scope: string;
  readonly process: ThreadShellProcess;
  cwd: string;
  timer?: ReturnType<typeof setTimeout>;
}

function result(call: AgentToolCall, content: string, isError = true) {
  const { threadId, callId } = call;
  const safe = threadSecretOutputGuard(threadId).redact(content);

  return create(AgentToolResultSchema, {
    callId,
    isError,
    content: redactSecretText(safe, secretPatterns(projectSecretJournalValues(threadId))),
  });
}

/** Only an admitted StartTurn can grant access. The MCP catalog and shell-reported cwd are informational. */
export class ThreadShells {
  readonly #turns = new Map<string, Turn>();
  readonly #started = new Set<string>();
  readonly #sessions = new Map<string, Session>();
  readonly #closing = new Map<string, Promise<void>>();
  readonly #retry = new Map<string, ThreadShellProcess>();

  constructor(
    readonly ctx: HostContext,
    readonly ssh = new SshShells(),
  ) {}

  catalog(spec: ThreadSpec): ThreadShellSpec {
    const policy = shellPolicy(this.ctx.state, spec, spec.permissionMode);

    return { ...spec, enableThreadShell: Boolean(policy?.local), enableSshShell: Boolean(policy?.ssh) };
  }

  prepare(
    spec: ThreadSpec,
    turnId: string,
    mode: PermissionMode,
    current: () => boolean,
    reportOnly = false,
  ): ThreadShellSpec {
    const { threadId, provider, providerProfileId, providerBindingId, cwd } = spec;
    const policy = reportOnly ? undefined : shellPolicy(this.ctx.state, spec, mode);
    const scope = JSON.stringify([provider, providerProfileId, providerBindingId, cwd, mode, policy]);
    const old = this.#turns.get(threadId);
    old?.cancel.abort();
    this.#turns.delete(threadId);

    const local = this.#sessions.get(threadId);
    const remote = this.ssh.scope(threadId);

    if (!policy || (local && local.scope !== scope) || (remote && remote !== scope) || old?.busy)
      void this.#stop(threadId);

    if (policy)
      this.#turns.set(threadId, {
        spec,
        turnId,
        mode,
        current,
        scope,
        policy,
        cancel: new AbortController(),
        calls: old?.turnId === turnId ? old.calls : new Set(),
        busy: false,
        pendingChanges: 0,
        appliedMode: undefined,
      });

    return { ...spec, enableThreadShell: Boolean(policy?.local), enableSshShell: Boolean(policy?.ssh) };
  }

  /** Active admitted turn access for worker-side tools (e.g., process watchdogs). */
  turnAccess(threadId: string, turnId: string) {
    const turn = this.#turns.get(threadId);

    if (!turn || turn.turnId !== turnId || !turn.current() || turn.pendingChanges > 0) return undefined;

    return {
      spec: turn.spec,
      mode: turn.mode,
      policy: turn.policy,
      signal: turn.cancel.signal,
      current: () =>
        this.#turns.get(threadId) === turn &&
        turn.current() &&
        turn.pendingChanges === 0 &&
        !turn.cancel.signal.aborted,
    };
  }

  observe({ threadId, turnId, body }: ThreadEvent): void {
    if (body.case !== "turnFinished" && body.case !== "turnPermissionsChanged") return;
    const turn = this.#turns.get(threadId);

    if (turn?.turnId !== turnId) return;

    if (body.case === "turnPermissionsChanged") {
      turn.cancel.abort();
      void this.#stop(threadId);
      turn.appliedMode = body.value.permissionMode;

      return;
    }

    turn.cancel.abort();
    this.#turns.delete(threadId);

    if (turn.busy || body.value.outcome !== TurnOutcome.COMPLETED) void this.#stop(threadId);
  }

  // Invalidate pending answers before changing the harness. Only a confirmed switch can issue a new grant.
  changingPermissions(threadId: string, turnId: string) {
    const turn = this.#turns.get(threadId);

    if (turn?.turnId !== turnId) return;
    turn.cancel.abort();
    void this.#stop(threadId);

    if (!turn.pendingChanges) turn.appliedMode = undefined;
    turn.pendingChanges++;

    // Overlapping updates are serialized inside the SDK. Wait for all of them and use its last journaled mode.
    return () => {
      turn.pendingChanges--;

      if (turn.pendingChanges || this.#turns.get(threadId) !== turn || !turn.current()) return;
      const mode = turn.appliedMode;

      if (mode !== undefined && shellPolicy(this.ctx.state, turn.spec, mode))
        this.prepare(turn.spec, turnId, mode, turn.current);
    };
  }

  async call(call: AgentToolCall, signal?: AbortSignal, shellCurrent?: () => boolean): Promise<AgentToolResult> {
    const { threadId, turnId } = call;
    const turn = this.#turns.get(threadId);

    if (
      !turn ||
      turn.turnId !== turnId ||
      call.cancelled ||
      !call.callId ||
      call.botId ||
      call.connectorAccountId ||
      (call.toolName !== THREAD_SHELL && call.toolName !== SSH_SHELL) ||
      !this.#current(turn) ||
      !shellCurrent?.()
    )
      return result(call, unavailable);

    if (turn.calls.has(call.callId))
      return result(call, "Duplicate shell request. Check the original result. No command was sent.");
    turn.calls.add(call.callId);

    if (turn.busy) return result(call, "The thread shell is busy. Wait for the previous command to finish.");

    const expires = call.expiresAt ? timestampDate(call.expiresAt).getTime() : Infinity;

    if (!(Date.now() < expires)) return result(call, "Shell request expired. No command was sent.");

    if (this.ctx.state.secrets.hasPrivateFile(threadId))
      return result(call, "A private secret file is active. Use the native command tool for this turn.");
    turn.busy = true;
    const cancelled = signal ? AbortSignal.any([signal, turn.cancel.signal]) : turn.cancel.signal;

    const current = () =>
      Date.now() < expires && this.#current(turn) && shellCurrent() && !this.ctx.state.secrets.hasPrivateFile(threadId);

    try {
      if (call.toolName === SSH_SHELL) {
        const { ssh } = turn.policy;

        if (!ssh) return result(call, "SSH is unavailable in this permission mode.");

        const remote = await this.ssh.call(call.argumentsJson, {
          threadId,
          scope: turn.scope,
          policy: ssh,
          signal: cancelled,
          dataDir: this.ctx.state.options.dataDir,
          current,
          beforeStart: () => this.ctx.state.requireMemoryForNewWork(),
          approve: (command, reason, cwd, closed) =>
            approveShellRequest(
              this.ctx,
              call,
              command,
              cwd,
              closed ? AbortSignal.any([cancelled, closed]) : cancelled,
              reason,
            ),
        });

        return result(call, remote.content, remote.isError);
      }

      return await this.#local(call, turn, cancelled, current);
    } catch {
      return result(call, "Could not confirm the shell result. Check the command’s effects before continuing.");
    } finally {
      turn.busy = false;
    }
  }

  async #local(call: AgentToolCall, turn: Turn, cancelled: AbortSignal, current: () => boolean) {
    const { threadId } = call;
    const { local } = turn.policy;

    if (!local) return result(call, unavailable);
    const parsed = decodeShellCommand(call.argumentsJson);

    if (Option.isNone(parsed) || !validShellCommand(parsed.value.command))
      return result(call, "Supply one command and optional reset and timeout_ms values.");

    const { command, reset, timeout_ms: timeout = 30_000 } = parsed.value;
    const previous = this.#sessions.get(threadId);

    if (!previous && !reset && this.#started.has(threadId))
      return result(
        call,
        "The previous shell ended. No command was sent. Use reset with a directory check to start again in the workspace.",
      );

    if (previous?.timer) clearTimeout(previous.timer);

    try {
      if (cancelled.aborted) return result(call, interrupted);

      const cwd = reset || !previous ? shellRealPath(turn.spec.cwd) : previous.cwd;

      if (!validShellDirectory(cwd)) return result(call, "The shell directory cannot be verified.");

      if (local.ask && !(await approveShellRequest(this.ctx, call, command, cwd, cancelled)))
        return result(call, cancelled.aborted ? interrupted : "Permission denied. The command did not run.");

      if (cancelled.aborted || !current() || this.#sessions.get(threadId) !== previous)
        return result(call, interrupted);

      if (reset || !previous) await this.#stopLocal(threadId);

      if (cancelled.aborted || !current()) return result(call, interrupted);

      const session = this.#sessions.get(threadId);

      if (!reset && session !== previous) return result(call, interrupted);

      if (!session && shellRealPath(turn.spec.cwd) !== cwd) return result(call, interrupted);
      const shell = session ?? this.#start(turn, local, cwd);
      const deadline = AbortSignal.timeout(timeout);
      const execution = AbortSignal.any([cancelled, deadline]);

      try {
        const response = await shell.process.run(command, execution, cwd, current);

        if (execution.aborted || !current() || !validShellDirectory(response.cwd)) throw new Error("Shell interrupted");
        shell.cwd = response.cwd;

        if (response.contextMismatch)
          return result(
            call,
            "The directory changed. The command did not run. Current directory: " + JSON.stringify(shell.cwd),
          );

        return result(
          call,
          [
            "Exit code " + response.exitCode,
            (session ? "Continuing " : "Started ") +
              shell.process.shell +
              (shell.cwd ? " in " + JSON.stringify(shell.cwd) : ""),
            response.output,
          ].join("\n"),
          response.exitCode !== 0,
        );
      } catch {
        try {
          if (this.#sessions.get(threadId) === shell) await this.#stopLocal(threadId);
          else await this.#closing.get(threadId);
        } catch {
          return result(
            call,
            "The command may have run. Could not confirm shell cleanup. Check for running processes.",
          );
        }

        return result(
          call,
          deadline.aborted
            ? "Command timed out. The shell was closed."
            : "The shell closed before reporting a result. The command may have run. Check its effects before continuing.",
        );
      }
    } catch {
      return result(call, "The persistent shell could not start. Use the agent’s native tools.");
    } finally {
      const session = this.#sessions.get(threadId);

      if (session && this.#turns.get(threadId) === turn)
        session.timer = setTimeout(() => void this.#stopLocal(threadId), IDLE_MS).unref();
    }
  }

  #current(turn: Turn) {
    const { state } = this.ctx;
    const { threadId, cwd, provider } = turn.spec;
    const sandbox = turn.policy.local?.sandbox;

    if (sandbox && (!state.config?.codex.enabled || state.config.codex.executable !== sandbox.executable)) return false;

    return (
      !turn.cancel.signal.aborted &&
      this.#turns.get(threadId) === turn &&
      !!state.link &&
      state.running.has(threadId + "/" + turn.turnId) &&
      state.cwds.get(threadId) === cwd &&
      state.threadProviders.get(threadId) === provider &&
      !state.nextWorkspaces.has(threadId) &&
      turn.current()
    );
  }

  #start(turn: Turn, policy: NonNullable<ShellPolicy["local"]>, cwd: string) {
    const { threadId } = turn.spec;
    this.ctx.state.requireMemoryForNewWork();
    const process = launchThreadShell(cwd, this.ctx.state, policy);
    const session: Session = { process, cwd, scope: turn.scope };
    this.#sessions.set(threadId, session);
    this.#started.add(threadId);

    const ended = () => {
      if (this.#sessions.get(threadId) === session) void this.#stopLocal(threadId);
    };

    void process.closed.then(ended, ended);

    return session;
  }

  #stop(threadId: string) {
    const closing = Promise.all([this.#stopLocal(threadId), this.ssh.close(threadId)]).then(() => {});
    void closing.catch(() => this.ctx.ops.log("Could not clean up the thread shell"));

    return closing;
  }

  #stopLocal(threadId: string) {
    const session = this.#sessions.get(threadId);
    const process = session?.process ?? this.#retry.get(threadId);

    if (!process) return this.#closing.get(threadId);
    this.#sessions.delete(threadId);
    this.#retry.delete(threadId);
    clearTimeout(session?.timer);

    const closing = process.close().then(
      () => {
        this.#closing.delete(threadId);
      },
      (error: Error) => {
        this.#closing.delete(threadId);
        this.#retry.set(threadId, process);
        throw error;
      },
    );

    this.#closing.set(threadId, closing);
    void closing.catch(() => this.ctx.ops.log("Could not clean up the thread shell"));

    return closing;
  }

  closeThread(threadId: string, turnId?: string): Promise<void> {
    const turn = this.#turns.get(threadId);

    if (turnId && turn?.turnId !== turnId) return Promise.resolve();
    this.#turns.delete(threadId);
    turn?.cancel.abort();

    return this.#stop(threadId);
  }

  releaseThread(threadId: string) {
    this.#started.delete(threadId);

    return this.closeThread(threadId);
  }

  async close() {
    const ids = new Set([
      ...this.#turns.keys(),
      ...this.#sessions.keys(),
      ...this.ssh.threadIds(),
      ...this.#closing.keys(),
      ...this.#retry.keys(),
    ]);

    await Promise.allSettled([...ids].map((id) => this.closeThread(id)));
  }
}
