import type { JsonObject } from "@canopy/domain";
import type { ServerWebSocket } from "bun";
import { Schema } from "effect";
import type { SlackTransport } from "../../../apps/gateway/src/messengers/slack.ts";

const FileList = Schema.fromJsonString(Schema.Array(Schema.Struct({ id: Schema.String })));

function slackUploads() {
  const uploads = new Map<string, Uint8Array>();
  const shared: URLSearchParams[] = [];
  let nextFile = 0;
  let nextShareResponse: Response | undefined;

  async function handle(request: Request, path: string) {
    if (path === "/api/files.getUploadURLExternal") {
      const id = `F${++nextFile}`;

      return Response.json({ ok: true, file_id: id, upload_url: new URL(`/upload/${id}`, request.url).href });
    }

    if (path.startsWith("/upload/")) {
      uploads.set(path.slice("/upload/".length), new Uint8Array(await request.arrayBuffer()));

      return new Response("OK");
    }

    if (path === "/api/files.completeUploadExternal") {
      const fields = new URLSearchParams(await request.text());
      shared.push(fields);

      if (nextShareResponse) {
        const response = nextShareResponse;
        nextShareResponse = undefined;

        return response;
      }

      const files = Schema.decodeUnknownSync(FileList)(fields.get("files"));

      if (!files.every((file) => uploads.has(file.id))) return Response.json({ ok: false, error: "file_not_found" });

      return Response.json({ ok: true, files });
    }

    return new Response(null, { status: 404 });
  }

  return {
    uploads,
    shared,
    handle,
    respondToNextShare: (response: Response) => {
      nextShareResponse = response;
    },
  };
}

/** Local Slack HTTP + Socket Mode boundary; no external network or model calls. */
export function slackMessengerFixture(channelType: "channel" | "group" = "channel", namesReady?: Promise<void>) {
  const sockets = new Set<ServerWebSocket>();
  const acknowledged = new Set<string>();
  const sent: URLSearchParams[] = [];
  const files = slackUploads();
  let refusal: string | undefined;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request, host) => {
      const path = new URL(request.url).pathname;

      if (path === "/socket") {
        if (host.upgrade(request)) return;

        return new Response(null, { status: 400 });
      }

      if (path === "/api/auth.test")
        return Response.json({ ok: true, bot_id: "BAPP", team_id: "TWORK", user_id: "UAPP" });

      if (path === "/api/bots.info") return Response.json({ ok: true, bot: { app_id: "AAPP" } });

      if (path === "/api/apps.connections.open")
        return Response.json({ ok: true, url: "wss://wss-primary.slack.com/link/?ticket=fixture" });

      if (namesReady && (path === "/api/users.info" || path === "/api/conversations.info")) await namesReady;

      if (namesReady && path === "/api/users.info" && new URL(request.url).searchParams.get("user") === "UOWNER")
        return Response.json({ ok: true, user: { id: "UOWNER", name: "ana", profile: { display_name: "Ana Ruiz" } } });

      if (
        namesReady &&
        path === "/api/conversations.info" &&
        new URL(request.url).searchParams.get("channel") === "CGENERAL"
      )
        return Response.json({ ok: true, channel: { id: "CGENERAL", name: "general" } });

      if (path === "/api/chat.postMessage") {
        const fields = new URLSearchParams(await request.text());
        sent.push(fields);

        if (refusal) {
          const error = refusal;
          refusal = undefined;

          return Response.json({ ok: false, error });
        }

        return Response.json({ ok: true, channel: fields.get("channel"), ts: `200.${sent.length}` });
      }

      return files.handle(request, path);
    },
    websocket: {
      open: (socket) => {
        sockets.add(socket);
        socket.send(JSON.stringify({ type: "hello", connection_info: { app_id: "AAPP" } }));
      },
      message: (_socket, message) => {
        const ack = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ envelope_id: Schema.String })))(
          message.toString(),
        );

        acknowledged.add(ack.envelope_id);
      },
      close: (socket) => {
        sockets.delete(socket);
      },
    },
  });

  const transport: SlackTransport = {
    apiBaseUrl: new URL("api/", server.url).href,
    connect: () => new WebSocket(`ws://127.0.0.1:${server.port}/socket`),
    reconnectDelayMs: 10,
  };

  const emitEvent = (id: string, event: JsonObject) => {
    const message = JSON.stringify({
      type: "events_api",
      envelope_id: id,
      payload: {
        type: "event_callback",
        event_id: id,
        team_id: "TWORK",
        api_app_id: "AAPP",
        event: { type: "message", channel: "CGENERAL", user: "UOWNER", channel_type: channelType, ...event },
      },
    });

    for (const socket of sockets) socket.send(message);
  };

  return {
    transport,
    acknowledged,
    connected: () => sockets.size,
    sent,
    uploads: files.uploads,
    shared: files.shared,
    respondToNextShare: files.respondToNextShare,
    refuseNextSend: (code: string) => {
      refusal = code;
    },
    emitEvent,
    emit: (
      id: string,
      text: string,
      timestamp: string,
      threadId: string | null = "100.1",
      files?: readonly { id: string; url_private?: string }[],
      eventType: "message" | "app_mention" = "message",
    ) =>
      emitEvent(id, {
        type: eventType,
        text,
        ts: timestamp,
        ...(threadId && { thread_ts: threadId }),
        ...(files && { files: [...files] }),
      }),
    close: () => server.stop(true),
  };
}
