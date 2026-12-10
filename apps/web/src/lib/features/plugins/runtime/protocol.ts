import { isJsonObject, isNumber, type JsonValue } from "@canopy/domain/json";

export const SOURCE_BYTES = 512 * 1024;
export const INPUT_BYTES = 64 * 1024;
export const RESULT_BYTES = 128 * 1024;
export const JSON_DEPTH = 24;
export const JSON_NODES = 4096;
export const MAX_ACTIVE_RUNTIMES = 8;
export const MAX_PENDING_CALLS = 16;
export const START_WATCHDOG_MS = 8000;
export const CALL_WATCHDOG_MS = 750;

const CALLS_PER_SECOND = 60;
const CALL_BURST = 16;
const encoder = new TextEncoder();

export function fitsUtf8(text: string, limit: number): boolean {
  return text.length <= limit && encoder.encode(text).byteLength <= limit;
}

export function isHandler(name: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]{0,99}$/.test(name);
}

export function isBoundedJson(value: JsonValue | undefined): value is JsonValue {
  let nodes = 0;

  function visit(item: JsonValue, depth: number): boolean {
    if (++nodes > JSON_NODES || depth > JSON_DEPTH) return false;

    if (isNumber(item)) return Number.isFinite(item);

    if (isJsonObject(item)) return Object.values(item).every((child) => visit(child, depth + 1));

    if (Array.isArray(item)) return item.every((child: JsonValue) => visit(child, depth + 1));

    return true;
  }

  return value !== undefined && visit(value, 0);
}

export class CallRate {
  #tokens = CALL_BURST;
  #last = performance.now();

  take(): boolean {
    const now = performance.now();
    this.#tokens = Math.min(CALL_BURST, this.#tokens + ((now - this.#last) * CALLS_PER_SECOND) / 1000);
    this.#last = now;

    if (this.#tokens < 1) return false;
    this.#tokens -= 1;

    return true;
  }
}

export type PluginCommand =
  | { kind: "start"; source: string }
  | { kind: "call"; id: number; handler: string; json: string };

export const failureMessage = {
  startup: "Plugin runtime could not start.",
  timeout: "Plugin execution timed out.",
  execution: "Plugin execution failed or exceeded its limits.",
  protocol: "Plugin runtime received an invalid message.",
} as const;

export type PluginReply =
  | { kind: "ready" }
  | { kind: "result"; id: number; json: string }
  | { kind: "rejected"; id: number; reason: "missing" | "rate" }
  | { kind: "failed"; reason: keyof typeof failureMessage };
