import type { WireObject, WireValue } from "./types.ts";
import { AcpError } from "./event-stream.ts";

export function isWireObject(value: WireValue | undefined): value is WireObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isText(value: WireValue | undefined): value is string {
  return typeof value === "string";
}

export function isCount(value: WireValue | undefined): value is number {
  return typeof value === "number";
}

export function isList(value: WireValue | undefined): value is readonly WireValue[] {
  return Array.isArray(value);
}

export function object(value: WireValue | undefined, field: string): WireObject {
  if (!isWireObject(value)) throw new AcpError(`Invalid ACP ${field}`, -32602);

  return value;
}

export function string(value: WireValue | undefined, field: string): string {
  if (!isText(value)) throw new AcpError(`Invalid ACP ${field}`, -32602);

  return value;
}

export function list(value: WireValue | undefined, field: string): readonly WireValue[] {
  if (!isList(value)) throw new AcpError(`Invalid ACP ${field}`, -32602);

  return value;
}
