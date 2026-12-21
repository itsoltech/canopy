import type { DeviceSessionDefaults, RunAgentTool } from "@canopy/contracts";
import { DEVICE_INVENTORY_PROBE_MS } from "@canopy/domain/device-inventory";
import type { LocalAutomationServer } from "../agent-tools-mcp/stdio.ts";
import { botSession } from "./bot-scope.ts";
import { DevicePool } from "./device-pool.ts";
import { createDeviceBackend } from "./device-backend.ts";
import { WorkerDeviceInventory } from "./device-inventory.ts";
import { managedDeviceMcp } from "./device-mcp.ts";
import type { AgentToolProbe } from "./probe.ts";
import { agentToolSession } from "./scope.ts";

/** Shared across all harness bridges and Preview clients on this worker. */
export class DeviceAutomation {
  readonly #pool: DevicePool;
  readonly inventory: WorkerDeviceInventory;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #closed = false;
  #recovering: Promise<void> | undefined;

  constructor(dataDir: string, probe: () => AgentToolProbe, changed: () => void) {
    const backend = createDeviceBackend(probe);
    this.#pool = new DevicePool({
      dataDir,
      backend,
      changed: () => {
        this.inventory.invalidate();

        if (this.#closed || this.#timer) return;
        this.#timer = setTimeout(() => {
          this.#timer = undefined;
          changed();
        }, 200);
        this.#timer.unref();
      },
    });
    this.inventory = new WorkerDeviceInventory(backend.inventory, (id) => this.#pool.reserved(id));
  }

  recover(): Promise<void> {
    this.#recovering ??= this.#pool.recover().catch((error: Error) => {
      this.#recovering = undefined;
      throw error;
    });

    return this.#recovering;
  }

  managed(session: string, defaults?: DeviceSessionDefaults): NonNullable<LocalAutomationServer["managed"]> {
    const managed = managedDeviceMcp(this.#pool, session, () => this.#pool.release(session), defaults);

    return {
      tools: managed.tools,
      ...(managed.catalog && { catalog: managed.catalog }),
      call: async (...args) => {
        try {
          await this.recover();

          return await managed.call(...args);
        } catch (error) {
          return {
            isError: true,
            content: [{ type: "text", text: error instanceof Error ? error.message : "Device reservation failed" }],
          };
        }
      },
    };
  }

  fence(threadId: string): void {
    this.#pool.fence(agentToolSession(threadId));
  }

  open(threadId: string): void {
    this.#pool.open(agentToolSession(threadId));
  }

  release(threadId: string): Promise<void> {
    const session = agentToolSession(threadId);

    return botSession(session) ? this.#pool.retire(session) : this.#pool.release(session);
  }

  close(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.inventory.close();

    return this.#pool.close();
  }

  current(threadId: string) {
    return this.#pool.current(agentToolSession(threadId));
  }

  leaseSignal(threadId: string) {
    return this.#pool.leaseSignal(agentToolSession(threadId));
  }

  touch(threadId: string, deviceId: string) {
    return this.#pool.use(agentToolSession(threadId), deviceId, () => Promise.resolve());
  }

  acquire(
    threadId: string,
    target: { id: string; platform: string; kind: string },
    boot: boolean,
    timeoutMs: number,
    signal: AbortSignal,
  ) {
    return this.#pool.acquire(
      agentToolSession(threadId),
      {
        deviceId: target.id,
        platform: target.platform,
        kind: target.kind,
        boot,
        timeoutMs: timeoutMs || DEVICE_INVENTORY_PROBE_MS,
        wait: timeoutMs > 0,
      },
      signal,
    );
  }

  canPreview(session: string, deviceId: string, platform: string): boolean {
    return this.#pool.canPreview(agentToolSession(session), deviceId, platform);
  }

  async use<T>(
    scope: RunAgentTool,
    signal: AbortSignal,
    work: () => Promise<T>,
    defaults?: DeviceSessionDefaults,
  ): Promise<T> {
    await this.recover();
    const session = agentToolSession(scope.session);

    const device = await this.#pool.acquire(
      session,
      {
        ...((scope.platform || (!scope.deviceId && !this.#pool.current(session) && defaults?.platform)) && {
          platform: scope.platform || defaults?.platform,
        }),
        ...(scope.deviceId && { deviceId: scope.deviceId }),
        ...(botSession(session) && { bot: true }),
        boot: false,
        wait: false,
        timeoutMs: DEVICE_INVENTORY_PROBE_MS,
      },
      signal,
    );

    scope.platform = device.platform;
    scope.deviceId = device.id;

    return this.#pool.use(session, device.id, work);
  }
}
