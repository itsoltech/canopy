import { broadRemoval, combinedNavigation } from "./ssh-command-checks.ts";
import { Option } from "effect";
import { decodeSshOperation, sshDestination } from "../providers/ssh-shell-tool.ts";
import { validShellCommand, validShellDirectory } from "./shell-approval.ts";
import { startSshShell } from "./ssh-shell-process.ts";
import type { ThreadShellProcess } from "./thread-shell-process.ts";
import type { SshPolicy } from "./thread-shell-policy.ts";

interface Access {
  threadId: string;
  scope: string;
  policy: SshPolicy;
  dataDir: string;
  signal: AbortSignal;
  current(): boolean;
  beforeStart(): void;
  approve(command: string, reason: string, cwd?: string, closed?: AbortSignal): Promise<boolean>;
}

interface Remote {
  readonly id: string;
  readonly scope: string;
  readonly target: string;
  readonly process: ThreadShellProcess;
  readonly user: string;
  readonly disconnected: AbortController;
  hostname: string;
  cwd: string;
  timer?: ReturnType<typeof setTimeout>;
}

function context(session: Remote) {
  return (
    "Remote SSH " +
    JSON.stringify({
      target: session.target,
      session_id: session.id,
      user: session.user,
      hostname: session.hostname,
      expected_cwd: session.cwd,
    })
  );
}

const failure = (content: string) => ({ content, isError: true });
const success = (content: string) => ({ content, isError: false });
const cancelled = "SSH request cancelled. No command was sent.";
const denied = "SSH permission denied. No command was sent.";

const uncertain =
  "SSH disconnected. The command may have run and remote processes may still be running. Verify the outcome before continuing.";

/** One SSH transport per thread, separate from the local process. No implicit open, switch or replay. */
export class SshShells {
  readonly #closing = new Map<string, Promise<void>>();
  readonly #sessions = new Map<string, Remote>();
  constructor(readonly launch = startSshShell) {}

  threadIds() {
    return [...this.#sessions.keys(), ...this.#closing.keys()];
  }

  scope(threadId: string) {
    return this.#sessions.get(threadId)?.scope;
  }

  close(threadId: string) {
    const session = this.#sessions.get(threadId);

    if (!session) return this.#closing.get(threadId);
    this.#sessions.delete(threadId);
    clearTimeout(session.timer);
    session.disconnected.abort();

    const closing = session.process.close().then(() => {
      this.#closing.delete(threadId);
    });

    void closing.catch(() => {});
    this.#closing.set(threadId, closing);

    return closing;
  }

  async call(args: string, access: Access) {
    const decoded = decodeSshOperation(args);

    if (Option.isNone(decoded)) return failure("Invalid SSH action or fields. Check the ssh_shell tool description.");
    const operation = decoded.value;
    const { threadId } = access;
    const session = this.#sessions.get(threadId);

    if (!access.current() || access.signal.aborted) return failure(cancelled);

    if (operation.action === "open") {
      if (session) return failure("An SSH connection is already open. Close it before switching.\n" + context(session));

      return this.#open(access, operation.target);
    }

    if (!session || session.scope !== access.scope)
      return failure("No open SSH session in this thread. No command was sent.");

    if (operation.action === "status") return success("Last confirmed context.\n" + context(session));

    if (session.id !== operation.session_id)
      return failure("SSH session mismatch. No command was sent. Use status to check the session.");

    if (operation.action === "close") {
      await this.close(threadId);

      return success("Closed SSH connection to " + session.target);
    }

    if (operation.target !== session.target || operation.expected_cwd !== session.cwd)
      return failure("SSH target or directory mismatch. No command was sent.\n" + context(session));

    const { command, timeout_ms: timeout = 30_000 } = operation;

    if (!validShellCommand(command)) return failure("Supply a nonempty SSH command without hidden control characters.");

    if (combinedNavigation(command))
      return failure(
        "Run cd separately and check the new directory before continuing. No command was sent.\n" + context(session),
      );

    if (broadRemoval(command))
      return failure(
        "Refused broad recursive removal. Verify the intended directory and choose a specific target.\n" +
          context(session),
      );

    clearTimeout(session.timer);

    try {
      const reason =
        "Run this command on " +
        session.target +
        " over SSH, outside the local sandbox. The server reports its name as " +
        session.hostname +
        ". Earlier commands can change how it runs.";

      if (access.policy.ask && !(await access.approve(command, reason, session.cwd, session.disconnected.signal)))
        return failure(access.signal.aborted || session.disconnected.signal.aborted ? cancelled : denied);

      if (access.signal.aborted || !access.current() || this.#sessions.get(threadId) !== session)
        return failure(cancelled);

      const deadline = AbortSignal.timeout(timeout);
      const signal = AbortSignal.any([access.signal, deadline]);

      try {
        const response = await session.process.run(command, signal, session.cwd);

        if (signal.aborted || !access.current() || !validShellDirectory(response.cwd) || !response.cwd.startsWith("/"))
          throw new Error("Missing SSH context");
        session.cwd = response.cwd;

        if (response.contextMismatch)
          return failure("Remote directory changed. The command did not run.\n" + context(session));

        return {
          content: ["Exit code " + response.exitCode, context(session), response.output].join("\n"),
          isError: response.exitCode !== 0,
        };
      } catch {
        if (this.#sessions.get(threadId) === session) await this.close(threadId);

        return failure((deadline.aborted ? "Command timed out. " : "") + uncertain);
      }
    } finally {
      this.#idle(threadId, session);
    }
  }

  #idle(threadId: string, session: Remote) {
    if (this.#sessions.get(threadId) !== session) return;

    session.timer = setTimeout(() => {
      if (this.#sessions.get(threadId) === session) void this.close(threadId);
    }, 15 * 60_000).unref();
  }

  async #open(access: Access, target: string) {
    const { threadId, scope, signal, policy } = access;
    const destination = sshDestination(target);

    if (!destination) return failure("Use user@host[:port] or user@[IPv6]:port. No SSH options or passwords.");

    const reason =
      "Open a persistent SSH connection outside the local sandbox and check the account, host and directory. Canopy uses a default key or SSH agent and skips SSH config files. Each command needs a separate approval.";

    if (
      policy.ask &&
      !(await access.approve(`ssh -F none -p ${destination.port} ${destination.user}@${destination.host}`, reason))
    )
      return failure(signal.aborted ? cancelled : denied);

    const closing = this.#closing.get(threadId);

    if (closing) await closing;

    if (signal.aborted || !access.current() || this.#sessions.has(threadId)) return failure(cancelled);

    let session: Remote | undefined;

    try {
      access.beforeStart();
      const process = this.launch(policy.executable, access.dataDir, destination);
      session = {
        id: crypto.randomUUID(),
        target,
        scope,
        process,
        user: destination.user,
        disconnected: new AbortController(),
        hostname: "",
        cwd: "",
      };
      this.#sessions.set(threadId, session);

      const ended = () => {
        const active = this.#sessions.get(threadId);

        if (active?.process !== process) return;
        void this.close(threadId);
      };

      void process.closed.then(ended, ended);

      const ready = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
      const result = await process.run("command -p id -un && command -p uname -n", ready);
      const [user, hostname, end, extra] = result.output.split("\n");

      if (
        result.exitCode !== 0 ||
        user !== destination.user ||
        !hostname ||
        !/^[a-zA-Z0-9_.-]{1,255}$/.test(hostname) ||
        end !== "" ||
        extra !== undefined ||
        !validShellDirectory(result.cwd) ||
        !result.cwd.startsWith("/") ||
        ready.aborted ||
        !access.current() ||
        this.#sessions.get(threadId) !== session
      )
        throw new Error("SSH identity or session changed");

      session.hostname = hostname;
      session.cwd = result.cwd;
      this.#idle(threadId, session);

      return success(context(session));
    } catch {
      if (session && this.#sessions.get(threadId) === session) await this.close(threadId);

      return failure(
        "Could not verify the SSH session. Check the address, known host key, public-key login, remote account and POSIX shell. No user command was sent.",
      );
    }
  }
}
