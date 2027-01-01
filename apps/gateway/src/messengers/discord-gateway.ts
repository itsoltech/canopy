import { discordControl } from "./discord-controls.ts";
import { Option, Schema } from "effect";
import {
  DiscordChannel,
  DiscordUser,
  GuildCreate,
  discordEvent,
  type DiscordChannels,
  type DiscordDispatch,
} from "./discord-events.ts";
import { discordError, discordRequest } from "./discord-http.ts";
import { DiscordJoins } from "./discord-join.ts";
import { MessengerError } from "./messenger-error.ts";
import type { MessengerRunOptions } from "./provider.ts";
import type { SlackWebSocket } from "./slack-http.ts";

/** Guilds, voice states, guild messages, direct messages and message content. */
const intents = (1 << 0) | (1 << 7) | (1 << 9) | (1 << 12) | (1 << 15);
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

/** Dispatch events received but not yet ingested on one connection. */
const MAX_PENDING_EVENTS = 1000;

const Frame = Schema.fromJsonString(
  Schema.Struct({
    op: Schema.Number,
    d: Schema.optional(Schema.Json),
    s: Schema.optional(Schema.NullOr(Schema.Number)),
    t: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);

const Hello = Schema.Struct({ heartbeat_interval: Schema.Number });

const Ready = Schema.Struct({
  session_id: Schema.String,
  resume_gateway_url: Schema.String.check(Schema.isPattern(/^wss:\/\/[^\s/]+$/)),
  user: DiscordUser,
  application: Schema.optional(Schema.Struct({ id: Schema.String })),
});

/** Resume state survives reconnects so Discord replays events missed while disconnected. */
export interface DiscordSession {
  id: string;
  applicationId: string;
  url: string;
  seq: number | null;
}

/** Per-account connection state that outlives one socket. */
export interface DiscordState {
  session?: DiscordSession | undefined;
  joinClaims?: Map<string, number>;
}

export interface DiscordGatewayOptions extends MessengerRunOptions {
  url: string;
  channels: DiscordChannels;
  state: DiscordState;
  signal: AbortSignal;
  probe?: boolean;
}

const configurationCloses = new Map([
  [4004, "unauthorized"],
  [4010, "invalid_shard"],
  [4011, "sharding_required"],
  [4012, "invalid_api_version"],
  [4013, "invalid_intents"],
  [4014, "message_content_intent"],
]);

const decoder =
  <A>(decode: (value: Schema.Json | undefined) => Option.Option<A>) =>
  (value: Schema.Json | undefined) =>
    Option.getOrUndefined(decode(value));

const decodeChannel = decoder(Schema.decodeUnknownOption(DiscordChannel));
const decodeGuild = decoder(Schema.decodeUnknownOption(GuildCreate));
const decodeHello = decoder(Schema.decodeUnknownOption(Hello));
const decodeReady = decoder(Schema.decodeUnknownOption(Ready));

const decodeLocation = decoder(
  Schema.decodeUnknownOption(Schema.Struct({ channel_id: Schema.String, guild_id: Schema.optional(Schema.String) })),
);

function startSession(data: Schema.Json | undefined, botUserId: string, seq: number | null): DiscordSession {
  const ready = decodeReady(data);

  if (!ready) throw discordError("retryable", "invalid_ready");

  if (!ready.user.bot || ready.user.id !== botUserId) throw discordError("configuration", "bot_identity_mismatch");

  return {
    id: ready.session_id,
    applicationId: ready.application?.id ?? ready.user.id,
    url: ready.resume_gateway_url,
    seq,
  };
}

function closeError(code: number, state: DiscordGatewayOptions["state"]) {
  const configuration = configurationCloses.get(code);

  if (configuration) return discordError("configuration", configuration);

  // An invalid sequence or expired session cannot be resumed.
  if (code === 4007 || code === 4009) state.session = undefined;

  return discordError("retryable", `gateway_closed_${code}`);
}

async function resolveChannel(options: DiscordGatewayOptions, id: string) {
  if (options.channels.known(id)) return;

  try {
    const channel = decodeChannel(
      await discordRequest(`channels/${id}`, options.credentials.botToken, options.signal, options.transport),
    );

    if (channel) options.channels.record(channel);
  } catch (error) {
    if (error instanceof MessengerError && error.kind === "retryable") throw error;
  }

  if (!options.channels.known(id)) options.channels.record({ id, type: 0 });
}

async function dispatch(options: DiscordGatewayOptions, type: string, data: Schema.Json | undefined) {
  if (type === "GUILD_CREATE") {
    const guild = decodeGuild(data);

    for (const channel of [...(guild?.channels ?? []), ...(guild?.threads ?? [])]) options.channels.record(channel);

    return;
  }

  if (["THREAD_CREATE", "THREAD_UPDATE", "CHANNEL_CREATE", "CHANNEL_UPDATE"].includes(type)) {
    const channel = decodeChannel(data);

    if (channel) options.channels.record(channel);

    return;
  }

  if (type !== "MESSAGE_CREATE" && type !== "MESSAGE_UPDATE" && type !== "MESSAGE_DELETE") return;
  const located = decodeLocation(data);

  if (located?.guild_id) await resolveChannel(options, located.channel_id);
  const kind: DiscordDispatch = type;
  const event = discordEvent(kind, data ?? null, options.accountId, options.botUserId, options.channels);

  if ("ignored" in event) {
    options.log?.(`stage=ignored reason=${event.ignored}`);

    return;
  }

  try {
    const outcomes = await options.onEvent(event);
    options.log?.(`stage=ingest outcome=${outcomes?.join(",") ?? "handled"}`);
  } catch {
    throw discordError("retryable", "ingest_failed");
  }
}

/** Frames are parsed before queueing so a malformed one closes the connection at once. */
function parseFrame(message: MessageEvent) {
  const text = Option.getOrUndefined(Schema.decodeUnknownOption(Schema.String)(message.data));

  if (text === undefined || Buffer.byteLength(text) > MAX_FRAME_BYTES) return undefined;

  return Option.getOrUndefined(Schema.decodeUnknownOption(Frame)(text));
}

/** Voice controls and interaction acknowledgements cannot wait behind text ingest. */
function liveDispatch(
  options: DiscordGatewayOptions,
  joins: DiscordJoins,
  send: (op: number, data: Schema.Json) => boolean,
  type: string,
  data: Schema.Json,
) {
  const { discordPresence, state } = options;

  if (type === "MESSAGE_CREATE") discordPresence?.message(data);

  if (discordControl(type, data) || joins.consume(type, data)) return true;

  if (type === "READY") {
    const ready = decodeReady(data);

    if (ready?.user.bot && ready.user.id === options.botUserId) {
      discordPresence?.connected(send, false);
      joins.connected(ready.application?.id ?? ready.user.id, false);
    }
  } else if (type === "RESUMED" && state.session) {
    discordPresence?.connected(send, true);
    joins.connected(state.session.applicationId, true);
  } else discordPresence?.dispatch(type, data);

  return type === "VOICE_SERVER_UPDATE";
}

/** Liveness of one socket. Acknowledgements are recorded on arrival, never behind event ingest. */
function heartbeats(send: () => void, timedOut: () => void) {
  let acknowledged = true;
  let timer: ReturnType<typeof setInterval> | undefined;

  return {
    start(interval: number) {
      clearInterval(timer);
      timer = setInterval(() => {
        if (!acknowledged) return timedOut();
        acknowledged = false;
        send();
      }, interval);
    },
    acknowledge() {
      acknowledged = true;
    },
    stop() {
      clearInterval(timer);
    },
  };
}

/** One gateway connection. Completes or rejects on disconnect; the session is kept for a resume. */
export function discordGateway(options: DiscordGatewayOptions): Promise<void> {
  options.signal.throwIfAborted();
  const { state } = options;
  const joins = new DiscordJoins(options);
  const url = `${state.session?.url ?? options.url}/?v=10&encoding=json`;

  return new Promise((resolve, reject) => {
    let socket: SlackWebSocket;

    try {
      socket = options.transport?.connect?.(url) ?? new WebSocket(url);
    } catch {
      reject(discordError("retryable", "socket_connection_failed"));

      return;
    }

    let settled = false;
    // Dispatch events run one at a time, in order; control frames bypass this queue.
    let queue = Promise.resolve();
    let pending = 0;
    // Last sequence the gateway durably handled; heartbeats and resumes never claim more.
    let handled = state.session?.seq ?? null;
    const handshake = setTimeout(() => finish(discordError("retryable", "gateway_hello_timeout")), 20_000);
    const aborted = () => finish();

    const send = (op: number, d: Schema.Json) => {
      if (socket.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify({ op, d }));

      return true;
    };

    const heartbeat = heartbeats(
      () => send(1, handled),
      () => finish(discordError("retryable", "gateway_heartbeat_timeout")),
    );

    function finish(error?: MessengerError) {
      if (settled) return;
      settled = true;
      clearTimeout(handshake);
      heartbeat.stop();
      joins.disconnect();
      options.discordPresence?.disconnect();
      options.signal.removeEventListener("abort", aborted);
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      socket.close(error?.kind === "configuration" ? 1000 : 4000);
      options.log?.(`connection=disconnected reason=${error?.code ?? "closed"}`);

      if (!error) return resolve();

      if (options.signal.aborted) return reject(error);
      // Before a reconnect, an event already in ingest completes: the next connection resumes after it and never
      // overlaps it. Queued events are skipped; the resume replays them. Shutdown does not wait for the ingest.
      const stop = () => reject(error);
      options.signal.addEventListener("abort", stop, { once: true });
      void queue.then(() => {
        options.signal.removeEventListener("abort", stop);
        reject(error);
      });
    }

    async function connected() {
      clearTimeout(handshake);
      await options.onStatus?.("connected");
      options.log?.("connection=connected");

      if (options.probe) finish();
    }

    function hello(data: Schema.Json | undefined) {
      const interval = decodeHello(data)?.heartbeat_interval;

      if (interval === undefined) return finish(discordError("retryable", "invalid_hello"));
      heartbeat.start(interval);
      const token = options.credentials.botToken;

      if (state.session) send(6, { token, session_id: state.session.id, seq: state.session.seq });
      else send(2, { token, intents, properties: { os: "linux", browser: "canopy", device: "canopy" } });
    }

    function receive(frame: typeof Frame.Type) {
      if (frame.op === 10) hello(frame.d);
      else if (frame.op === 11) heartbeat.acknowledge();
      else if (frame.op === 1) send(1, handled);
      else if (frame.op === 7) finish(discordError("retryable", "reconnect_requested"));
      else if (frame.op === 9) {
        if (frame.d !== true) state.session = undefined;
        finish(discordError("retryable", "invalid_session", 2000));
      } else if (frame.op === 0 && frame.t) {
        // Keep the sequence for resume without queueing link codes, controls or ephemeral tokens.
        if (liveDispatch(options, joins, send, frame.t, frame.d ?? null))
          return enqueue("CONTROL", undefined, frame.s ?? null);
        enqueue(frame.t, frame.d, frame.s ?? null);
      }
    }

    function enqueue(type: string, data: Schema.Json | undefined, seq: number | null) {
      // A slow ingest must not buffer without bound; Discord replays the dropped tail after a resume.
      if (pending >= MAX_PENDING_EVENTS) return finish(discordError("retryable", "gateway_event_backlog"));
      pending++;
      queue = queue
        .then(() => (settled ? undefined : event(type, data, seq)))
        .catch((error: Error) => {
          finish(error instanceof MessengerError ? error : discordError("retryable", "gateway_failed"));
        })
        .finally(() => {
          pending--;
        });
    }

    async function event(type: string, data: Schema.Json | undefined, seq: number | null) {
      if (type === "READY") {
        state.session = startSession(data, options.botUserId, seq);
        await connected();
      } else if (type === "RESUMED") await connected();
      else await dispatch(options, type, data);

      if (seq !== null) {
        handled = seq;

        if (state.session) state.session.seq = seq;
      }
    }

    socket.onmessage = (message) => {
      const frame = parseFrame(message);

      if (!frame) return finish(discordError("retryable", "invalid_gateway_frame"));
      receive(frame);
    };

    socket.onclose = (close) => finish(closeError(close.code, state));
    socket.onerror = () => finish(discordError("retryable", "socket_connection_failed"));
    options.signal.addEventListener("abort", aborted, { once: true });

    if (options.signal.aborted) aborted();
  });
}
