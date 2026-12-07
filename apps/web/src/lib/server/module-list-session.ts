import { randomBytes } from "node:crypto";
import { isEntityId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";
import { error } from "@sveltejs/kit";

export type ModuleHomePosition = { homeId: string } & (
  | { homePageCursor: string; consumedOffset: number }
  | { projectAbsent: true }
);

export const restartModuleList = () =>
  new ConnectError("The list changed. Refresh to continue.", Code.FailedPrecondition);

export const moduleListBinding = (module: string, filters: Readonly<Record<string, string | number | boolean>>) =>
  JSON.stringify([module, filters]);

export function listParameter(params: URLSearchParams, name: string) {
  const [value, duplicate] = params.getAll(name);

  if (duplicate !== undefined) error(400, `Use one ${name} value.`);

  return value;
}

export function listBoolean(params: URLSearchParams, name: string) {
  const value = listParameter(params, name);

  if (value === undefined || value === "0" || value === "false") return false;

  if (value === "1" || value === "true") return true;
  error(400, `Invalid ${name} value.`);
}

export function listEnum(params: URLSearchParams, name: string, values: readonly string[]) {
  const value = listParameter(params, name) ?? "";

  if (value === "" || value === "all") return "";

  if (values.includes(value)) return value;
  error(400, `Invalid ${name} filter.`);
}

export function listQueryOptions(params: URLSearchParams) {
  const cursor = params.get("cursor") ?? "";
  const size = params.get("limit") ?? "";
  const limit = size === "" ? 30 : Number(size);
  const refresh = listBoolean(params, "refresh");
  const refreshSourceIds = [...new Set(params.getAll("refreshSourceId").map((id) => id.toLowerCase()))];
  const repository = listParameter(params, "repository") ?? "";

  if ((size && !/^\d+$/.test(size)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    error(400, "Invalid list page size.");

  if (cursor && !/^[A-Za-z0-9_-]{22}$/.test(cursor)) error(400, "Invalid list cursor.");

  if (cursor && (refresh || refreshSourceIds.length)) error(400, "Refresh must start a new list.");

  if (refreshSourceIds.some((id) => !isEntityId(id))) error(400, "Invalid refresh source.");

  if (
    repository &&
    (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository) ||
      repository.split("/").some((part) => part === "." || part === ".."))
  )
    error(400, "Enter a GitHub repository as owner/name.");

  return { cursor, limit, repository: repository.toLowerCase(), refresh, refreshSourceIds };
}

/** Only positions live across HTTP requests. All row and source data comes from an authorized home read. */
export class ModuleListSession {
  readonly #positions = new Map<
    string,
    {
      binding: string;
      key: string;
      expires: number;
      positions: readonly ModuleHomePosition[];
    }
  >();
  readonly #lifetime = new AbortController();

  constructor(readonly now = Date.now) {}

  signal(request: AbortSignal) {
    return AbortSignal.any([request, this.#lifetime.signal]);
  }

  resume(binding: string, cursor: string) {
    this.#lifetime.signal.throwIfAborted();
    const next = this.#positions.get(cursor);

    if (next && next.binding === binding && next.expires > this.now()) {
      this.#positions.delete(cursor);
      this.#positions.set(cursor, next);

      return next.positions;
    }

    throw restartModuleList();
  }

  store(binding: string, positions: readonly ModuleHomePosition[]) {
    this.#lifetime.signal.throwIfAborted();
    const now = this.now();
    const key = JSON.stringify(positions);

    for (const [cursor, next] of this.#positions) {
      if (next.expires <= now) this.#positions.delete(cursor);
      else if (next.binding === binding && next.key === key) {
        this.#positions.delete(cursor);
        this.#positions.set(cursor, next);

        return cursor;
      }
    }

    const cursor = randomBytes(16).toString("base64url");
    this.#positions.set(cursor, { binding, key, positions, expires: now + 300_000 });

    while (this.#positions.size > 64) this.#positions.delete(this.#positions.keys().next().value!);

    return cursor;
  }

  close() {
    this.#lifetime.abort();
    this.#positions.clear();
  }
}
