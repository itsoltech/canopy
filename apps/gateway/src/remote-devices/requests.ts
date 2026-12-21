import { createHash } from "node:crypto";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { AgentToolCall } from "@canopy/contracts";
import { isJsonObject, parseJson, str, type JsonObject } from "@canopy/domain/json";
import { remoteDeviceCallTimeoutMs, validateRemoteDeviceCall } from "@canopy/domain/remote-device-tools";
import { AGENT_WORKER_ID } from "../core/agent-tools-validation.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { DeviceRefusal } from "./errors.ts";

export interface DeviceAction {
  name: string;
  args: JsonObject;
}

export interface Invocation extends DeviceAction {
  call: AgentToolCall;
  source: WorkerConnection;
  controller: AbortController;
  expires: number;
  inspecting: WorkerConnection[];
}

export function routedAction(call: AgentToolCall, route: string): DeviceAction {
  if (
    call.botId ||
    call.connectorAccountId ||
    call.toolName !== route ||
    ![call.callId, call.threadId, call.turnId].every((id) => AGENT_WORKER_ID.test(id)) ||
    !/^[A-Za-z0-9_.:-]{0,256}$/.test(call.itemId) ||
    Buffer.byteLength(call.argumentsJson) > 100_000
  )
    throw new DeviceRefusal("Invalid Device request.");
  const data = parseJson(call.argumentsJson);

  if (!isJsonObject(data) || !isJsonObject(data["arguments"])) throw new DeviceRefusal("Invalid Device arguments.");

  return { name: str(data["name"]), args: data["arguments"] };
}

export function actionOf(call: AgentToolCall): DeviceAction {
  const { name, args } = routedAction(call, "route_agent_device");

  try {
    validateRemoteDeviceCall(name, args);
  } catch {
    throw new DeviceRefusal("This Device operation or its arguments are unavailable for a shared mobile device.");
  }

  return { name, args };
}

interface SeenCall {
  workerId: string;
  signature: string;
  expires: number;
  active?: Invocation;
}

/** In-memory replay tombstones contain a digest, never an MCP payload or result. */
export class AutomationRequests {
  constructor(
    readonly parse: (call: AgentToolCall) => DeviceAction,
    readonly timeout: (name: string) => number,
  ) {}

  readonly #seen = new Map<string, SeenCall>();
  readonly #queues = new Map<string, { size: number; tail: Promise<void> }>();

  begin(call: AgentToolCall, source: WorkerConnection): Invocation {
    const action = this.parse(call);
    const now = Date.now();
    const expires = call.expiresAt ? timestampDate(call.expiresAt).getTime() : 0;

    if (!Number.isFinite(expires) || expires <= now || expires > now + this.timeout(action.name) + 10_000)
      throw new DeviceRefusal("The Device request deadline is invalid or expired.");

    const signature = createHash("sha256")
      .update(JSON.stringify([source.workerId, call.threadId, call.turnId, call.itemId, expires, call.argumentsJson]))
      .digest("hex");

    const known = this.#seen.get(call.callId);

    if (known) {
      if (call.cancelled && known.signature === signature && known.active?.source === source)
        known.active.controller.abort();
      throw new DeviceRefusal("This Device call has already been received. Its action will not be repeated.");
    }

    let recent = 0;

    for (const [id, seen] of this.#seen) {
      if (!seen.active && seen.expires <= now) this.#seen.delete(id);
      else if (seen.workerId === source.workerId) recent++;
    }

    if (recent >= 1024 || this.#seen.size >= 4096)
      throw new DeviceRefusal("Too many recent Device calls. Wait for a previous call to expire.");
    const seen: SeenCall = { workerId: source.workerId, signature, expires };
    this.#seen.set(call.callId, seen);

    if (call.cancelled) throw new DeviceRefusal("The Device call was cancelled.");
    const invocation = { ...action, call, source, controller: new AbortController(), expires, inspecting: [] };
    seen.active = invocation;

    return invocation;
  }

  finish(invocation: Invocation) {
    const seen = this.#seen.get(invocation.call.callId);

    if (seen?.active === invocation) delete seen.active;
  }

  invalidate(matches: (invocation: Invocation) => boolean) {
    for (const seen of this.#seen.values()) {
      if (seen.active && matches(seen.active)) seen.active.controller.abort();
    }
  }

  /** A native MCP's refs and input stream are ordered. Preview acquisition uses the very same lane. */
  enqueue<T>(threadId: string, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    const queue = this.#queues.get(threadId) ?? { size: 0, tail: Promise.resolve() };

    if (queue.size >= 32) throw new DeviceRefusal("Too many Device actions are waiting for this thread.");
    this.#queues.set(threadId, queue);
    queue.size++;

    const result = Promise.withResolvers<T>();
    const cancelWaiting = () => result.reject(signal.reason);
    signal.addEventListener("abort", cancelWaiting, { once: true });
    queue.tail = queue.tail.then(async () => {
      signal.removeEventListener("abort", cancelWaiting);

      try {
        signal.throwIfAborted();
        result.resolve(await work());
      } catch (error) {
        result.reject(error);
      } finally {
        queue.size--;

        if (!queue.size) this.#queues.delete(threadId);
      }
    });

    return result.promise;
  }
}

export class DeviceRequests extends AutomationRequests {
  constructor() {
    super(actionOf, remoteDeviceCallTimeoutMs);
  }
}
