import { create } from "@bufbuild/protobuf";
import { AgentTool, AgentToolOutputSchema, type AgentToolOutput, type RunAgentTool } from "@canopy/contracts";
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { agentToolOperationArgs } from "./argv.ts";
import { botBrowserProbe, botDeviceEnv, forgetBotTarget } from "./bot-environment.ts";
import { botSession, validateBotScope } from "./bot-scope.ts";
import { AgentToolDiscoveryCache } from "./cache.ts";
import { closeBrowserSession, drainCleanup } from "./cleanup.ts";
import type { DeviceAutomation } from "./device-automation.ts";
import { runAgentToolOperation } from "./operations.ts";
import { serializeAgentTool } from "./queue.ts";
import { AgentToolRefused, agentProbeOptions, type AgentToolsOptions } from "./reports.ts";
import { agentToolSpec } from "./specs.ts";

export { botSession };

interface Session {
  platform: string;
  deviceId: string;
  opened: boolean;
  closed: boolean;
  idle?: ReturnType<typeof setTimeout>;
  releasing?: Promise<void>;
}

// UUIDs are random, so neither the time of creation nor the last valid command can be inferred.
// Record only the single-use card ID and pending browser cleanup, never arguments or tool output.
// DevicePool journals its own native cleanup before granting a lease.
function journal<T>(path: string, work: (db: Database) => T) {
  const db = new Database(path, { create: true, strict: true });

  try {
    db.exec(
      "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, browser_pending INTEGER NOT NULL) WITHOUT ROWID",
    );

    return work(db);
  } finally {
    db.close();
  }
}

const closed = () => new AgentToolRefused("BOT_AUTOMATION_CLOSED", "This bot automation session has ended.");

export class BotAutomation {
  readonly #sessions = new Map<string, Session>();
  readonly #cache = new AgentToolDiscoveryCache();
  readonly #path: string;
  #closed = false;

  constructor(
    private readonly options: AgentToolsOptions,
    private readonly devices: DeviceAutomation,
    private readonly installing: (tool: AgentTool) => boolean,
    private readonly idleMs = 180_000,
  ) {
    this.#path = join(options.dataDir, "bot-automation.sqlite");
  }

  #admit(command: RunAgentTool): Session {
    const { session, deviceId, platform, tool } = command;
    const active = this.#sessions.get(session);

    if (active) {
      if (active.platform !== platform || active.deviceId !== deviceId)
        throw new Error("The bot session is reserved for another device.");

      return active;
    }

    const release = command.operation === "release";

    const inserted = journal(
      this.#path,
      (db) =>
        db
          .query("INSERT OR IGNORE INTO sessions VALUES (?, ?)")
          .run(session, Number(tool === AgentTool.BROWSER && !release)).changes,
    );

    if (!inserted && !release) throw closed();
    const entry: Session = { platform, deviceId, opened: false, closed: false };

    if (!release) this.#sessions.set(session, entry);

    return entry;
  }

  async run(command: RunAgentTool): Promise<AgentToolOutput> {
    if (this.#closed || !botSession(command.session)) throw closed();
    validateBotScope(command);
    const { session, operation, tool } = command;

    if (operation !== "release") agentToolOperationArgs(command, "screenshot.png");
    const entry = this.#admit(command);

    if (entry.closed && operation !== "release") throw closed();

    if (operation === "release") {
      await this.#release(session);

      return create(AgentToolOutputSchema, { operation });
    }

    const assertOpen = () => {
      if (entry.closed || this.#closed) throw closed();

      if (this.installing(tool))
        throw new AgentToolRefused("AGENT_TOOL_INSTALL_RUNNING", "Automation tool installation in progress.");
    };

    return serializeAgentTool(session, async () => {
      clearTimeout(entry.idle);

      try {
        assertOpen();

        if (tool === AgentTool.BROWSER && !entry.opened && operation !== "open")
          throw new Error("Start this browser with open and an HTTP or HTTPS address.");
        const output = await this.#execute(command, entry, assertOpen);
        assertOpen();

        if (operation === "open" || operation === "close") entry.opened = operation === "open";

        return output;
      } finally {
        if (!entry.closed) this.#expire(session, entry);
      }
    });
  }

  async #execute(command: RunAgentTool, entry: Session, assertOpen: () => void) {
    const { session, tool } = command;
    const dataDir = this.options.dataDir;
    const spec = agentToolSpec(tool, dataDir);
    const browser = tool === AgentTool.BROWSER;
    const source = agentProbeOptions(this.options);
    const probe = browser ? botBrowserProbe(dataDir, source) : source;
    // The device pool verifies the exact live target. Doctor must not start a daemon before reservation.
    const found = await this.#cache.discover(spec, probe, command, browser ? "runtime" : "catalog");

    if (!found.installed || found.version !== spec.version || (!found.ready && (browser || found.detail)))
      throw new AgentToolRefused("AGENT_TOOL_NOT_READY", found.detail || "Automation tool unavailable.");
    assertOpen();
    const env = probe.env ?? process.env;

    if (browser)
      return runAgentToolOperation(
        command,
        found.path,
        found.browserExecutable ? { ...env, AGENT_BROWSER_EXECUTABLE_PATH: found.browserExecutable } : env,
        assertOpen,
      );

    return this.devices.use(command, AbortSignal.timeout(60_000), async () => {
      assertOpen();

      const native = botDeviceEnv(dataDir, session, env);

      // A named screenshot needs an active session. Keep snapshot refs on that same session.
      if (!entry.opened && (command.operation === "snapshot" || command.operation === "screenshot")) {
        await runAgentToolOperation({ ...command, operation: "open" }, found.path, native, assertOpen);
        entry.opened = true;
      }

      return runAgentToolOperation(command, found.path, native, assertOpen);
    });
  }

  #expire(session: string, entry: Session) {
    if (this.#closed) return;
    entry.idle = setTimeout(() => {
      void this.#release(session).catch(() => undefined);
    }, this.idleMs);
    entry.idle.unref();
  }

  #release(session: string): Promise<void> {
    const entry = this.#sessions.get(session);

    if (!entry) return Promise.resolve();

    if (entry.releasing) return entry.releasing;
    // Fence synchronously before draining any command already admitted to the per-card queue.
    entry.closed = true;
    clearTimeout(entry.idle);
    entry.releasing = serializeAgentTool(session, async () => {
      if (session.startsWith("browser-")) await this.#closeBrowser(session);
      else await this.devices.release(session);
      this.#sessions.delete(session);
    })
      .catch((cause: unknown) => {
        this.#expire(session, entry);
        throw cause;
      })
      .finally(() => {
        delete entry.releasing;
      });

    return entry.releasing;
  }

  async #closeBrowser(session: string) {
    const probe = botBrowserProbe(this.options.dataDir, agentProbeOptions(this.options));
    await closeBrowserSession(probe, session);
    forgetBotTarget(probe.sockets, session);
    journal(this.#path, (db) => db.query("UPDATE sessions SET browser_pending=0 WHERE id=?").run(session));
  }

  async recover() {
    if (!existsSync(this.#path)) return;

    const rows = journal(this.#path, (db) =>
      db.query<{ id: string }, []>("SELECT id FROM sessions WHERE browser_pending=1").all(),
    );

    const orphaned = rows.filter(({ id }) => botSession(id) && id.startsWith("browser-") && !this.#sessions.has(id));
    await drainCleanup(orphaned.map(({ id }) => this.#closeBrowser(id)));
  }

  async close() {
    this.#closed = true;
    await drainCleanup([...this.#sessions.keys()].map((session) => this.#release(session)));
  }
}
