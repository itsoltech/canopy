import { json } from "@sveltejs/kit";
import type { DescMessage, JsonValue, MessageShape } from "@bufbuild/protobuf";
import type { Schema } from "effect";
import type { UiDomainClients } from "@canopy/client-state/ui-services";
import type { QueryFetch } from "@canopy/domain/shared-query";
import { encode } from "#lib/shared/wire.ts";
import { readBody, readMessage } from "./body.ts";
import type { BffReads } from "./bff-reads.ts";
import { bffSession } from "./bff-session.ts";
import { callDomains } from "./gateway.ts";

/** The part of SvelteKit's RequestEvent a thin RPC route reads. */
export interface RpcEvent<P> {
  params: P;
  url: URL;
  request: Request;
}

export type RpcHandler<P> = (event: RpcEvent<P>) => Promise<Response>;

/**
 * Decodes and checks the request before the gateway call, outside its error mapping: a bad body or parameter stays
 * a 4xx and never reaches the gateway.
 */
export interface BodyReader<P, B> {
  read(event: RpcEvent<P>): Promise<B>;
}

/** A contract message in protobuf JSON (strict: unknown fields are 400s). */
export const messageBody = <D extends DescMessage>(schema: D): BodyReader<unknown, MessageShape<D>> => ({
  read: ({ request }) => readMessage(request, schema),
});

/** A JSON body checked by an Effect schema (strict: excess properties are 400s). */
export const schemaBody = <S extends Schema.Codec<unknown>>(schema: S): BodyReader<unknown, S["Type"]> => ({
  read: ({ request }) => readBody(request, schema),
});

/** How a call's result becomes the JSON response. */
export interface Reply<R> {
  encode(value: R): JsonValue;
  /** A shared BFF read of the result under `key` (bff-reads.ts). */
  shared?: (reads: BffReads, key: string, fetch: QueryFetch<R>) => Promise<R>;
}

/** The result as protobuf JSON of its contract message; it can be a shared BFF read. */
export const messageReply = <D extends DescMessage>(schema: D): Reply<MessageShape<D>> => ({
  encode: (value) => encode(schema, value),
  shared: (reads, key, fetch) => reads.read(key, schema, fetch),
});

interface RouteOptions<P, R> {
  reply?: Reply<R>;
  /** Serves the call as the shared BFF read of this key (requires a message reply). */
  read?: (event: RpcEvent<P>) => string;
  /** Shared BFF reads that a successful call makes stale. */
  invalidates?: readonly string[];
  /** Adds `cache-control: no-store` for responses with private or fast-changing state. */
  noStore?: boolean;
}

type WithBody<P, B, R> = RouteOptions<P, R> & {
  body: BodyReader<NoInfer<P>, B>;
  call: (domains: UiDomainClients, input: RpcEvent<P> & { body: B }, signal: AbortSignal) => Promise<R>;
};

type WithoutBody<P, R> = RouteOptions<P, R> & {
  body?: undefined;
  call: (domains: UiDomainClients, input: RpcEvent<P>, signal: AbortSignal) => Promise<R>;
};

/**
 * A BFF route that forwards one gateway call through the domain UI clients: decodes the body, runs the call with
 * gateway errors mapped to HTTP errors (`call` in gateway.ts), optionally shares or invalidates BFF reads, and
 * encodes the result. Routes with their own streaming, cookies or response shaping stay hand-written.
 */
export function rpcRoute<P, B, R>(route: WithBody<P, B, R>): RpcHandler<P>;
export function rpcRoute<P, R>(route: WithoutBody<P, R>): RpcHandler<P>;
export function rpcRoute<P, B, R>(route: WithBody<P, B, R> | WithoutBody<P, R>): RpcHandler<P> {
  // An empty JSON object by default: the browser does not need the result.
  const reply: Reply<R> = route.reply ?? { encode: () => ({}) };
  const headers = route.noStore ? { "cache-control": "no-store" } : undefined;
  const { read, invalidates = [] } = route;

  if (read && !reply.shared) throw new Error("A shared BFF read needs a message reply");

  /** Decodes the body first, outside the gateway error mapping: a bad body stays a 4xx. */
  async function bind(input: RpcEvent<P>): Promise<(domains: UiDomainClients, signal: AbortSignal) => Promise<R>> {
    if (!route.body) {
      const { call } = route;

      return (domains, signal) => call(domains, input, signal);
    }

    const { call } = route;
    const body = await route.body.read(input);

    return (domains, signal) => call(domains, { ...input, body }, signal);
  }

  return async (event) => {
    const input = { params: event.params, url: event.url, request: event.request };
    const run = await bind(input);

    const result = await callDomains(async (domains) => {
      // The session of this call: a target switch while it runs must not invalidate the next gateway's reads.
      const session = read || invalidates.length ? bffSession() : undefined;
      const fetch = (signal: AbortSignal) => run(domains, signal);

      const value =
        read && session && reply.shared
          ? await reply.shared(session.reads, read(input), fetch)
          : await fetch(input.request.signal);

      for (const key of invalidates) session?.reads.invalidate(key);

      return value;
    });

    return json(reply.encode(result), headers && { headers });
  };
}
