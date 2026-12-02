import { ui } from "@canopy/contracts";
import { isJsonObject, type JsonObject } from "@canopy/domain/json";
import type { PluginActivityField, PluginActivitySubscription } from "@canopy/domain/plugin-package";
import { requestJson } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";
import { INPUT_BYTES } from "../runtime/protocol.ts";

const pollInterval = 1000;
const messageTextBudget = 24 * 1024;
const messageTextOverhead = 40;
const textEncoder = new TextEncoder();
const feeds = new Map<string, ActivityFeed>();
const textProjections = new WeakMap<JsonObject, { bytes: number; fit: (limit: number) => JsonObject }>();

interface ActivityCall {
  model?: JsonObject;
  event: JsonObject;
}

function jsonBytes(data: JsonObject): number {
  return textEncoder.encode(JSON.stringify(data)).byteLength;
}

export function fitWorkActivityInput(input: ActivityCall): ActivityCall {
  const { model, event } = input;
  const snapshot = model?.["workActivity"];

  if (!model || !isJsonObject(snapshot)) return input;
  const projection = textProjections.get(snapshot);

  if (!projection) return input;

  // Measure the exact settings, event, and surface data for this invocation.
  const available = INPUT_BYTES - jsonBytes({ event, model: { ...model, workActivity: null } }) + 4;

  if (projection.bytes <= available) return input;

  return { event, model: { ...model, workActivity: projection.fit(available) } };
}

export type WorkActivityTarget = {
  scope: PluginActivitySubscription["scope"];
  threadId?: string;
  botId?: string;
  projectId?: string;
};

interface Listener {
  readonly fields: readonly PluginActivityField[];
  readonly receive: (snapshot: JsonObject | null) => void;
  fingerprint?: string;
}

function messageView(
  { id, role, createdAt, text, textTruncated }: ui.PluginActivityMessage,
  budget: { remaining: number } | undefined,
): JsonObject {
  const metadata = { id, role, ...(createdAt && { createdAt }) };

  if (!budget || text === undefined || (role !== "agent" && role !== "bot")) return metadata;

  if (budget.remaining <= messageTextOverhead) return { ...metadata, textTruncated: true };

  // Count escaped JSON and reserve room for the member names, flag, and separators.
  const bytes = textEncoder.encode(JSON.stringify(text)).byteLength + messageTextOverhead;

  if (bytes > budget.remaining) return { ...metadata, textTruncated: true };
  budget.remaining -= bytes;

  return { ...metadata, text, ...(textTruncated && { textTruncated: true }) };
}

function actorView(
  actor: ui.PluginActivityActor,
  fields: readonly PluginActivityField[],
  budget: { remaining: number } | undefined,
): JsonObject {
  return {
    id: actor.id,
    kind: actor.kind,
    state: actor.state,
    ...(actor.parentId && { parentId: actor.parentId }),
    ...(actor.name && { name: actor.name }),
    ...(fields.includes("tools") && {
      tools: actor.tools.map(({ id, name, status, startedAt, finishedAt }) => ({
        id,
        name,
        status,
        ...(startedAt && { startedAt }),
        ...(finishedAt && { finishedAt }),
      })),
    }),
    ...(fields.includes("usage") &&
      actor.usage && {
        usage: {
          inputTokens: actor.usage.inputTokens.toString(),
          outputTokens: actor.usage.outputTokens.toString(),
          cachedInputTokens: actor.usage.cachedInputTokens.toString(),
        },
      }),
    ...((budget || fields.includes("messages")) && {
      messages: actor.messages.map((message) => messageView(message, budget)),
    }),
  };
}

function snapshotView(snapshot: ui.GetPluginActivityResponse, fields: readonly PluginActivityField[]): JsonObject {
  if (!fields.includes("messageText")) {
    return {
      actors: snapshot.actors.map((actor) => actorView(actor, fields, undefined)),
      truncated: snapshot.truncated,
    };
  }

  const metadata = snapshot.actors.map((actor) => actorView(actor, fields, { remaining: 0 }));

  function fit(limit: number): JsonObject {
    const actors = [...metadata];
    const projected = { actors, truncated: snapshot.truncated };
    let remaining = limit - jsonBytes(projected);

    while (remaining < 0 && actors.length) {
      actors.pop();
      projected.truncated = true;
      remaining = limit - jsonBytes(projected);
    }

    const budget = { remaining: Math.min(messageTextBudget, remaining) };

    if (budget.remaining <= 0) return projected;

    return {
      ...projected,
      actors: snapshot.actors.slice(0, actors.length).map((actor) => actorView(actor, fields, budget)),
    };
  }

  const projected = fit(INPUT_BYTES);
  textProjections.set(projected, { bytes: jsonBytes(projected), fit });

  return projected;
}

class ActivityFeed {
  readonly listeners = new Set<Listener>();
  #abort = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly profile: string,
    private readonly target: WorkActivityTarget,
  ) {}

  start() {
    void this.#poll();
  }

  stop() {
    clearTimeout(this.#timer);
    this.#abort.abort();
  }

  async #poll() {
    const { signal } = this.#abort;
    const fields = new Set([...this.listeners].flatMap((listener) => listener.fields));
    const query = new URLSearchParams(this.target);

    for (const field of fields) query.append("field", field);

    let snapshot: ui.GetPluginActivityResponse | undefined;

    try {
      const payload = await requestJson("GET", `/api/plugin-activity?${query}`, undefined, 5000, signal, {
        "x-canopy-plugin-scope": this.profile,
      });

      snapshot = decode(ui.GetPluginActivityResponseSchema, payload);
    } catch {
      // Treat a failed read as unavailable so an old projection cannot survive a change of permissions or connection.
    }

    if (signal.aborted) return;

    for (const listener of this.listeners) {
      // A new listener may have requested fields that were unavailable when this request started.
      if (snapshot && !listener.fields.every((field) => fields.has(field))) continue;

      const value = snapshot ? snapshotView(snapshot, listener.fields) : null;

      const fingerprint = JSON.stringify(value);

      if (listener.fingerprint === fingerprint) continue;
      listener.fingerprint = fingerprint;
      listener.receive(value);
    }

    if (!signal.aborted) this.#timer = setTimeout(() => void this.#poll(), pollInterval);
  }
}

export function watchWorkActivity(
  profile: string,
  target: WorkActivityTarget,
  fields: readonly PluginActivityField[],
  receive: Listener["receive"],
): () => void {
  // The text feed selects replies. The metadata feed also reports messages from the owner.
  const key = JSON.stringify([profile, target, fields.includes("messageText")]);
  const existing = feeds.get(key);
  const feed = existing ?? new ActivityFeed(profile, target);
  const listener: Listener = { fields, receive };
  feed.listeners.add(listener);

  if (!existing) {
    feeds.set(key, feed);
    feed.start();
  }

  return () => {
    feed.listeners.delete(listener);

    if (feed.listeners.size) return;
    feed.stop();
    feeds.delete(key);
  };
}
