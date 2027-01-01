import { parseJson, type JsonObject } from "@canopy/domain/json";
import { Schema } from "effect";
import { createHash } from "node:crypto";
import type { CloudJob, CloudOptions } from "./provider.ts";

export type Send = (request: Request) => Promise<Response>;

export const id = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }));
export const meta = Schema.Struct({ pagination: Schema.Struct({ next_page: Schema.Null }) });
const errorCode = Schema.Struct({ error: Schema.Struct({ code: Schema.String }) });

const action = Schema.Struct({
  id,
  command: Schema.String,
  status: Schema.Literals(["running", "success", "error"]),
  resources: Schema.Array(Schema.Struct({ id, type: Schema.String })),
});

export const operation = Schema.Struct({ action });
export const operations = Schema.Struct({ actions: Schema.Array(action) });

export type Action = typeof action.Type;

export class Refused extends Error {}

export class Missing extends Error {}

async function read(response: Response) {
  if (response.status === 204) return null;

  if (!response.body) throw new Error("Missing Hetzner response.");

  const chunks: Uint8Array[] = [];
  let size = 0;

  for await (const chunk of response.body) {
    size += chunk.length;

    if (size > 2_000_000) throw new Error("Hetzner response too large.");
    chunks.push(chunk);
  }

  return parseJson(Buffer.concat(chunks).toString("utf8"));
}

export function hetznerApi({ access, template, signal }: CloudOptions, send: Send) {
  const token = access.credentials["apiKey"];
  const location = access.settings["location"] || "nbg1";
  const size = template.size || "cpx22";

  if (
    access.infrastructure !== "hetzner" ||
    template.image !== "canopy:auto" ||
    !token ||
    !/^[a-zA-Z0-9]+$/.test(token) ||
    !/^[a-z]+\d+$/.test(location) ||
    !/^[a-z]+\d+$/.test(size)
  )
    throw new Error("Check the Hetzner Cloud token, location and server type.");

  // The token is project-specific. A different project's empty inventory cannot prove deletion.
  const scope = createHash("sha256").update(token).digest("hex");

  function identity(job: CloudJob) {
    if (
      job.scope !== scope ||
      !Schema.is(Schema.String.check(Schema.isUUID()))(job.id) ||
      !/^[a-f\d]{32}$/.test(job.nonce) ||
      (job.server !== undefined && !/^[1-9]\d*$/.test(job.server))
    )
      throw new Error("Canopy couldn’t verify the original Hetzner allocation.");

    return {
      name: "canopy-" + job.id,
      labels: { "canopy-job": job.id, "canopy-pool": template.id, "canopy-allocation": job.nonce },
    };
  }

  async function request<T>(
    path: string,
    schema: Schema.Decoder<T>,
    method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
    body?: JsonObject,
  ): Promise<T> {
    const timeout = AbortSignal.timeout(10_000);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;

    try {
      deadline.throwIfAborted();

      const response = await send(
        new Request("https://api.hetzner.cloud/v1/" + path, {
          method,
          signal: deadline,
          redirect: "error",
          credentials: "omit",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          ...(body && { body: JSON.stringify(body) }),
        }),
      );

      const { status } = response;
      const data = await read(response);

      if (!response.ok) {
        const { code } = Schema.decodeUnknownSync(errorCode)(data).error;

        if (method === "GET" && status === 404 && code === "not_found") throw new Missing("Hetzner resource missing.");

        if (
          method === "POST" &&
          ([400, 401, 403, 404, 422, 429].includes(status) ||
            (status === 412 && ["resource_unavailable", "primary_ip_version_mismatch"].includes(code)))
        )
          throw new Refused("Hetzner rejected the request. Check project permissions and capacity.");
      }

      const expected = method === "POST" ? 201 : method === "DELETE" && !path.startsWith("servers/") ? 204 : 200;

      if (status !== expected) throw new Error("Unexpected Hetzner response.");

      return Schema.decodeUnknownSync(schema)(data);
    } catch (error) {
      // Neither transport nor schema failures are safe to expose.
      if (error instanceof Missing || error instanceof Refused) throw error;

      throw new Error(deadline.aborted ? "Hetzner request timed out." : "Could not verify the Hetzner response.");
    }
  }

  async function wait(initial: Action) {
    let current = initial;
    const deadline = Date.now() + 90_000;

    while (current.status === "running" && Date.now() < deadline) {
      await Bun.sleep(1000);
      current = (await request("actions/" + initial.id, operation)).action;

      if (current.id !== initial.id || current.command !== initial.command)
        throw new Error("Unexpected Hetzner action.");
    }

    if (current.status !== "success") throw new Error("Hetzner did not complete the action.");
  }

  return { request, wait, location, size, scope, identity, template };
}

export type Api = ReturnType<typeof hetznerApi>;

export function only<T>(items: readonly T[]): T {
  const item = items[0];

  if (items.length !== 1 || !item) throw new Error("Expected one matching Hetzner resource.");

  return item;
}

export function references(action: Action, server: string) {
  return (
    action.command === "create_server" && action.resources.some((r) => r.type === "server" && String(r.id) === server)
  );
}
